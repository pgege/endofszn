import { Injectable } from '@nestjs/common';
import { UpdateChannelInput } from '@vendure/common/lib/generated-types';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Channel,
    ChannelService,
    CurrencyCode,
    EventBus,
    ID,
    idsAreEqual,
    isGraphQlErrorResult,
    Order,
    OrderService,
    ProductVariantPrice,
    RequestContext,
    SellerService,
    TransactionalConnection,
    UserInputError,
    Zone,
} from '@vendure/core';
import { PlatformContextService } from '../../tenancy/services/platform-context.service';
import { StoreChanges, StoreEvent } from '../store.events';
import { FormerAddress, StoreDomainService, storefrontUrlFor } from './store-domain.service';

export const STORE_CURRENCIES = [CurrencyCode.USD, CurrencyCode.CAD, CurrencyCode.GBP, CurrencyCode.EUR, CurrencyCode.AUD];
const MAX_NAME_LENGTH = 60;
const CART_STATES = ['AddingItems', 'ArrangingPayment'];

export interface StoreProfile {
    id: ID;
    name: string;
    address: string;
    storefrontUrl: string;
    formerAddresses: FormerAddress[];
    currencyCode: CurrencyCode;
    currencyCodes: CurrencyCode[];
    pricesIncludeTax: boolean;
    sellingRegion: Zone;
}

export interface UpdateStoreProfileInput {
    name?: string | null;
    address?: string | null;
    currencyCode?: CurrencyCode | null;
    pricesIncludeTax?: boolean | null;
    sellingRegionId?: ID | null;
}

export function storeNameOf(channel: Channel): string {
    return (channel.customFields as { storefrontName?: string | null }).storefrontName || channel.code;
}

export function validStoreName(name: string | null | undefined): string {
    const trimmed = name?.trim() ?? '';
    if (!trimmed || trimmed.length > MAX_NAME_LENGTH) {
        throw new UserInputError(`A store name is 1 to ${MAX_NAME_LENGTH} characters`);
    }
    return trimmed;
}

@Injectable()
export class StoreProfileService {
    constructor(
        private connection: TransactionalConnection,
        private channelService: ChannelService,
        private sellerService: SellerService,
        private orderService: OrderService,
        private platform: PlatformContextService,
        private domains: StoreDomainService,
        private eventBus: EventBus,
    ) {}

    async profile(ctx: RequestContext): Promise<StoreProfile> {
        return this.describe(ctx, await this.storeChannel(ctx));
    }

    async update(ctx: RequestContext, input: UpdateStoreProfileInput): Promise<StoreProfile> {
        const channel = await this.storeChannel(ctx);
        const before = await this.describe(ctx, channel);
        const name = input.name != null ? validStoreName(input.name) : before.name;
        const address = input.address != null ? input.address.trim().toLowerCase() : before.address;
        const currencyCode = input.currencyCode ?? before.currencyCode;
        if (!STORE_CURRENCIES.includes(currencyCode)) {
            throw new UserInputError(`A store sells in one of ${STORE_CURRENCIES.join(', ')}`);
        }
        const pricesIncludeTax = input.pricesIncludeTax ?? before.pricesIncludeTax;
        const regionId = input.sellingRegionId ?? before.sellingRegion.id;

        const platformCtx = (await this.platform.superadmin()).copy(channel);
        const changes = await this.connection.withTransaction(platformCtx, async tx => {
            const changed: StoreChanges = {};
            const update: UpdateChannelInput = { id: channel.id };
            if (name !== before.name) {
                changed.name = { before: before.name, after: name };
                update.customFields = { storefrontName: name };
                await this.sellerService.update(tx, { id: channel.sellerId as ID, name });
            }
            if (address !== before.address) {
                await this.domains.claim(tx, channel.id, address);
                changed.address = { before: before.address, after: address };
            }
            if (currencyCode !== before.currencyCode) {
                await this.copyPrices(tx, channel.id, before.currencyCode, currencyCode);
                update.defaultCurrencyCode = currencyCode;
                update.availableCurrencyCodes = [currencyCode];
                changed.currencyCode = { before: before.currencyCode, after: currencyCode };
            }
            if (pricesIncludeTax !== before.pricesIncludeTax) {
                update.pricesIncludeTax = pricesIncludeTax;
                changed.pricesIncludeTax = { before: before.pricesIncludeTax, after: pricesIncludeTax };
            }
            if (!idsAreEqual(regionId, before.sellingRegion.id)) {
                const region = await this.connection.getEntityOrThrow(tx, Zone, regionId);
                update.defaultTaxZoneId = region.id;
                update.defaultShippingZoneId = region.id;
                changed.sellingRegion = { before: before.sellingRegion.name, after: region.name };
            }
            if (Object.keys(update).length > 1) {
                const updated = await this.channelService.update(tx, update);
                if (isGraphQlErrorResult(updated)) {
                    throw new UserInputError(updated.message);
                }
                if (changed.currencyCode || changed.pricesIncludeTax || changed.sellingRegion) {
                    await this.repriceCarts(tx.copy(updated));
                }
            }
            return changed;
        });

        const updated = await this.storeChannel(ctx);
        if (Object.keys(changes).length) {
            await this.eventBus.publish(new StoreEvent(ctx.copy(updated), updated, 'updated', ctx.activeUserId as ID, changes));
        }
        return this.describe(ctx, updated);
    }

    private async storeChannel(ctx: RequestContext): Promise<Channel> {
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Select a store first');
        }
        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: ctx.channelId },
            relations: { defaultTaxZone: true, defaultShippingZone: true },
        });
        if (!channel) {
            throw new UserInputError('Select a store first');
        }
        return channel;
    }

    private async describe(ctx: RequestContext, channel: Channel): Promise<StoreProfile> {
        const address = await this.domains.addressOf(ctx, channel.id);
        return {
            id: channel.id,
            name: storeNameOf(channel),
            address,
            storefrontUrl: storefrontUrlFor(address),
            formerAddresses: await this.domains.formerAddresses(ctx, channel.id),
            currencyCode: channel.defaultCurrencyCode,
            currencyCodes: STORE_CURRENCIES,
            pricesIncludeTax: channel.pricesIncludeTax,
            sellingRegion: channel.defaultTaxZone,
        };
    }

    private async copyPrices(ctx: RequestContext, channelId: ID, from: CurrencyCode, to: CurrencyCode): Promise<void> {
        await this.connection.getRepository(ctx, ProductVariantPrice).query(
            `INSERT INTO "product_variant_price" ("price", "currencyCode", "channelId", "variantId")
             SELECT p."price", $3::varchar, p."channelId", p."variantId" FROM "product_variant_price" p
             WHERE p."channelId" = $1 AND p."currencyCode" = $2
             AND NOT EXISTS (
                 SELECT 1 FROM "product_variant_price" q
                 WHERE q."channelId" = p."channelId" AND q."variantId" = p."variantId" AND q."currencyCode" = $3::varchar
             )`,
            [channelId, from, to],
        );
    }

    private async repriceCarts(ctx: RequestContext): Promise<void> {
        const carts: Array<{ id: ID }> = await this.connection
            .getRepository(ctx, Order)
            .createQueryBuilder('order')
            .select('order.id', 'id')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('order.active = :active', { active: true })
            .andWhere('order.state IN (:...states)', { states: CART_STATES })
            .getRawMany();
        for (const { id } of carts) {
            const order = await this.orderService.findOne(ctx, id);
            if (order) {
                await this.orderService.applyPriceAdjustments(ctx, order, order.lines);
            }
        }
    }
}
