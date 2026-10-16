import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Channel,
    ChannelService,
    Country,
    EventBus,
    ID,
    idsAreEqual,
    isGraphQlErrorResult,
    LanguageCode,
    Order,
    OrderService,
    Province,
    ProvinceService,
    Region,
    RequestContext,
    SearchService,
    TaxCategoryService,
    TaxRate,
    TaxRateService,
    TransactionalConnection,
    UserInputError,
    Zone,
    ZoneService,
} from '@vendure/core';
import { Not } from 'typeorm';
import { StoreTaxCategory } from '../../tenancy/entities/store-tax-category.entity';
import { PlatformContextService } from '../../tenancy/services/platform-context.service';
import { storeTaxCategoryId } from '../../tenancy/store-tax-category';
import { StoreTaxEvent } from '../store.events';
import { countryZone, PROVINCES, regionOf, TaxRegion, taxRegionsOf } from '../tax-regions';

export interface StoreTaxRateView {
    region: TaxRegion;
    percentage: number;
}

export interface StoreTaxView {
    homeRegion: TaxRegion | null;
    homeRate: number;
    pricesIncludeTax: boolean;
    rates: StoreTaxRateView[];
}

const CART_STATES = ['AddingItems', 'ArrangingPayment'];
const MAX_PERCENTAGE = 50;
const COUNTRY_BY_CURRENCY: Record<string, string> = { USD: 'US', CAD: 'CA', GBP: 'GB', AUD: 'AU' };

const englishName = (region: Region) =>
    region.translations?.find(translation => translation.languageCode === LanguageCode.en)?.name ?? region.translations?.[0]?.name ?? region.code;

@Injectable()
export class StoreTaxService {
    constructor(
        private connection: TransactionalConnection,
        private platform: PlatformContextService,
        private channelService: ChannelService,
        private zoneService: ZoneService,
        private provinceService: ProvinceService,
        private taxCategoryService: TaxCategoryService,
        private taxRateService: TaxRateService,
        private orderService: OrderService,
        private search: SearchService,
        private eventBus: EventBus,
    ) {}

    async regions(ctx: RequestContext): Promise<TaxRegion[]> {
        return taxRegionsOf(await this.zoneService.getAllWithMembers(ctx));
    }

    async countryZone(ctx: RequestContext, countryCode: string): Promise<Zone | undefined> {
        return countryZone(await this.freshZones(ctx), countryCode);
    }

    provinces(countryCode: string): Array<{ code: string; name: string }> {
        return (PROVINCES[countryCode.toUpperCase()] ?? []).map(([code, name]) => ({ code, name }));
    }

    async view(ctx: RequestContext): Promise<StoreTaxView> {
        const channel = await this.storeChannel(ctx);
        const regions = new Map((await this.regions(ctx)).map(region => [String(region.zoneId), region]));
        const categoryId = await storeTaxCategoryId(this.connection, channel.id);
        const rates = categoryId ? await this.connection.getRepository(ctx, TaxRate).find({ where: { categoryId, enabled: true } }) : [];
        return {
            homeRegion: regions.get(String(channel.defaultShippingZone?.id)) ?? null,
            homeRate: rates.find(rate => idsAreEqual(rate.zoneId, channel.defaultTaxZone?.id))?.value ?? 0,
            pricesIncludeTax: channel.pricesIncludeTax,
            rates: rates
                .map(rate => ({ region: regions.get(String(rate.zoneId)), percentage: rate.value }))
                .filter((rate): rate is StoreTaxRateView => !!rate.region)
                .sort((a, b) => a.region.name.localeCompare(b.region.name)),
        };
    }

    async setRate(ctx: RequestContext, regionCode: string, percentage: number): Promise<StoreTaxView> {
        if (!Number.isFinite(percentage) || percentage < 0 || percentage > MAX_PERCENTAGE) {
            throw new UserInputError(`A tax rate is 0 to ${MAX_PERCENTAGE}%`);
        }
        return this.change(ctx, regionCode, Math.round(percentage * 1000) / 1000);
    }

    async removeRate(ctx: RequestContext, regionCode: string): Promise<StoreTaxView> {
        return this.change(ctx, regionCode, null);
    }

    async homeTaxZone(ctx: RequestContext, channelId: ID, region: Zone, zones?: Zone[]): Promise<Zone> {
        const home = regionOf(region);
        if (home?.type !== 'province') {
            return region;
        }
        const categoryId = await storeTaxCategoryId(this.connection, channelId);
        const own = categoryId
            ? await this.connection.getRepository(ctx, TaxRate).exists({ where: { categoryId, zoneId: region.id, enabled: true } })
            : false;
        if (own) {
            return region;
        }
        const country = (zones ?? (await this.zoneService.getAllWithMembers(ctx))).find(zone => idsAreEqual(regionOf(zone)?.id, home.parentId));
        return country ?? region;
    }

    async repriceCarts(ctx: RequestContext): Promise<void> {
        const carts: Array<{ id: ID }> = await this.connection
            .getRepository(ctx, Order)
            .createQueryBuilder('order')
            .select('order.id', 'id')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('order.active = :active', { active: true })
            .andWhere('order.state IN (:...states)', { states: CART_STATES })
            .getRawMany();
        for (const { id } of carts) {
            const cartCtx = ctx.copy();
            const order = await this.orderService.findOne(cartCtx, id);
            if (order) {
                await this.orderService.applyPriceAdjustments(cartCtx, order, order.lines);
            }
        }
    }

    async createStoreCategory(ctx: RequestContext, channel: Channel): Promise<void> {
        const category = await this.taxCategoryService.create(ctx, { name: 'Standard rate', isDefault: false });
        await this.connection.getRepository(ctx, StoreTaxCategory).save(new StoreTaxCategory({ channelId: channel.id, taxCategoryId: category.id }));
    }

    async alignRegions(): Promise<void> {
        const ctx = await this.platform.superadmin();
        await this.connection.withTransaction(ctx, async tx => {
            const countries = await this.connection.getRepository(tx, Country).find({ relations: { translations: true } });
            if (!countries.length) {
                return;
            }
            const provinceRepo = this.connection.getRepository(tx, Province);
            const provinces = await provinceRepo.find({ relations: { translations: true } });
            for (const [countryCode, list] of Object.entries(PROVINCES)) {
                const country = countries.find(candidate => candidate.code === countryCode);
                if (!country) continue;
                for (const [code, name] of list) {
                    if (provinces.some(province => province.code === code && idsAreEqual(province.parentId, country.id))) continue;
                    const created = await this.provinceService.create(tx, { code, enabled: true, translations: [{ languageCode: LanguageCode.en, name }] });
                    await provinceRepo.update(created.id, { parentId: country.id });
                    provinces.push(Object.assign(created, { parentId: country.id }));
                }
            }
            const zoneRepo = this.connection.getRepository(tx, Zone);
            const zoned = new Set(
                (await zoneRepo.find({ relations: { members: true } }))
                    .map(zone => regionOf(zone))
                    .filter((region): region is Region => !!region)
                    .map(region => String(region.id)),
            );
            const countryName = new Map(countries.map(country => [String(country.id), englishName(country)]));
            const ours = provinces.filter(province => countries.some(c => idsAreEqual(c.id, province.parentId) && PROVINCES[c.code]));
            for (const region of [...countries, ...ours]) {
                if (zoned.has(String(region.id))) continue;
                const name = region.type === 'province' ? `${englishName(region)}, ${countryName.get(String(region.parentId))}` : englishName(region);
                await zoneRepo.save(new Zone({ name, members: [region] }));
            }
        });
    }

    async alignStores(): Promise<void> {
        const ctx = await this.platform.superadmin();
        const reindex = new Set<string>();
        await this.connection.withTransaction(ctx, async tx => {
            const zones = await this.freshZones(tx);
            const channels = await this.connection.getRepository(tx, Channel).find({
                where: { code: Not(DEFAULT_CHANNEL_CODE) },
                relations: { defaultShippingZone: { members: true }, defaultTaxZone: true },
            });
            const mapped = new Set((await this.connection.getRepository(tx, StoreTaxCategory).find()).map(row => String(row.channelId)));
            for (const channel of channels) {
                if (!mapped.has(String(channel.id))) {
                    await this.createStoreCategory(tx, channel);
                    reindex.add(String(channel.id));
                }
                const country = regionOf(channel.defaultShippingZone) ? undefined : COUNTRY_BY_CURRENCY[channel.defaultCurrencyCode];
                const zone = country ? countryZone(zones, country) : undefined;
                if (zone) {
                    await this.updateChannel(tx, { id: channel.id, defaultShippingZoneId: zone.id, defaultTaxZoneId: zone.id });
                    reindex.add(String(channel.id));
                }
                if (await this.syncHomeTaxZone(tx, channel.id, zones)) {
                    reindex.add(String(channel.id));
                }
            }
            const [moved]: [Array<{ channelId: ID }>, number] = await this.connection.getRepository(tx, StoreTaxCategory).query(
                `UPDATE "product_variant" pv SET "taxCategoryId" = stc."taxCategoryId"
                 FROM "product_variant_channels_channel" pvc
                 JOIN "store_tax_category" stc ON stc."channelId" = pvc."channelId"
                 WHERE pvc."productVariantId" = pv."id" AND pv."taxCategoryId" IS DISTINCT FROM stc."taxCategoryId"
                 RETURNING stc."channelId"`,
            );
            moved.forEach(row => reindex.add(String(row.channelId)));
        });
        for (const channelId of reindex) {
            const channel = await this.channelService.findOne(ctx, channelId);
            if (channel) {
                await this.search.reindex(ctx.copy(channel));
            }
        }
    }

    async syncHomeTaxZone(ctx: RequestContext, channelId: ID, zones?: Zone[]): Promise<boolean> {
        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: channelId },
            relations: { defaultShippingZone: { members: true }, defaultTaxZone: true },
        });
        if (!channel?.defaultShippingZone) {
            return false;
        }
        const home = await this.homeTaxZone(ctx, channelId, channel.defaultShippingZone, zones);
        if (idsAreEqual(home.id, channel.defaultTaxZone?.id)) {
            return false;
        }
        await this.updateChannel(ctx, { id: channelId, defaultTaxZoneId: home.id });
        return true;
    }

    private async change(ctx: RequestContext, regionCode: string, percentage: number | null): Promise<StoreTaxView> {
        const channel = await this.storeChannel(ctx);
        const region = (await this.regions(ctx)).find(candidate => candidate.code === regionCode.trim().toUpperCase());
        if (!region) {
            throw new UserInputError('Choose a country, US state or Canadian province');
        }
        const categoryId = await storeTaxCategoryId(this.connection, channel.id);
        if (categoryId == null) {
            throw new UserInputError("This store's tax isn't set up yet");
        }
        const platformCtx = (await this.platform.superadmin()).copy(channel);
        const before = await this.connection.withTransaction(platformCtx, async tx => {
            await this.connection
                .getRepository(tx, Channel)
                .createQueryBuilder('channel')
                .setLock('pessimistic_write')
                .where('channel.id = :id', { id: channel.id })
                .getOne();
            const existing = await this.connection.getRepository(tx, TaxRate).findOne({ where: { categoryId, zoneId: region.zoneId } });
            const previous = existing?.enabled ? existing.value : null;
            if (previous === percentage) {
                return previous;
            }
            if (percentage == null) {
                if (existing) await this.taxRateService.delete(tx, existing.id);
            } else if (existing) {
                await this.taxRateService.update(tx, { id: existing.id, value: percentage, enabled: true });
            } else {
                await this.taxRateService.create(tx, { name: `${channel.code} ${region.code}`, enabled: true, value: percentage, categoryId, zoneId: region.zoneId });
            }
            await this.syncHomeTaxZone(tx, channel.id);
            const updated = await this.channelService.findOne(tx, channel.id);
            await this.repriceCarts(updated ? tx.copy(updated) : tx);
            return previous;
        });
        if (before !== percentage) {
            const updated = (await this.channelService.findOne(ctx, channel.id)) ?? channel;
            await this.eventBus.publish(
                new StoreTaxEvent(ctx.copy(updated), updated, { code: region.code, name: region.name }, before, percentage, ctx.activeUserId),
            );
        }
        return this.view(ctx);
    }

    private async updateChannel(ctx: RequestContext, input: { id: ID; defaultShippingZoneId?: ID; defaultTaxZoneId?: ID }): Promise<void> {
        const updated = await this.channelService.update(ctx, input);
        if (isGraphQlErrorResult(updated)) {
            throw new UserInputError(updated.message);
        }
    }

    private async freshZones(ctx: RequestContext): Promise<Zone[]> {
        const zones = await this.connection.getRepository(ctx, Zone).find({ relations: { members: { translations: true } } });
        zones.forEach(zone => zone.members.forEach(member => Object.assign(member, { name: englishName(member) })));
        return zones;
    }

    private async storeChannel(ctx: RequestContext): Promise<Channel> {
        const channel =
            ctx.channel.code === DEFAULT_CHANNEL_CODE
                ? null
                : await this.connection.getRepository(ctx, Channel).findOne({
                      where: { id: ctx.channelId },
                      relations: { defaultTaxZone: true, defaultShippingZone: true },
                  });
        if (!channel) {
            throw new UserInputError('Select a store first');
        }
        return channel;
    }
}
