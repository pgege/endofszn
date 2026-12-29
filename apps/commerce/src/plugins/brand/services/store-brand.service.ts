import { type Brand, brandSchema } from '@endofszn/store-brand';
import { Injectable } from '@nestjs/common';
import { Asset, AssetService, EventBus, ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { StorefrontSettingsEvent } from '../../checkout/checkout.events';
import { changesBetween } from '../../checkout/services/settings-input';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { StoreBrand } from '../entities/store-brand.entity';

export type UpdateStoreBrandInput = Brand & { logoId?: ID | null };

export type StoreBrandView = { [Field in keyof Brand]-?: NonNullable<Brand[Field]> | null } & { logo: Asset | null };

const FIELDS = ['primary', 'accent', 'headingFont', 'bodyFont', 'radius'] as const;

function viewOf(stored: StoreBrand | null): StoreBrandView {
    return {
        logo: stored?.logo ?? null,
        primary: stored?.primary ?? null,
        accent: stored?.accent ?? null,
        headingFont: (stored?.headingFont ?? null) as StoreBrandView['headingFont'],
        bodyFont: (stored?.bodyFont ?? null) as StoreBrandView['bodyFont'],
        radius: stored?.radius ?? null,
    };
}

function flat(stored: StoreBrand): Record<(typeof FIELDS)[number] | 'logoId', string | null> {
    return { primary: stored.primary, accent: stored.accent, headingFont: stored.headingFont, bodyFont: stored.bodyFont, radius: stored.radius, logoId: stored.logoId == null ? null : String(stored.logoId) };
}

@Injectable()
export class StoreBrandService {
    constructor(
        private connection: TransactionalConnection,
        private assets: AssetService,
        private eventBus: EventBus,
    ) {}

    async forStore(ctx: RequestContext, channelId: ID = ctx.channelId): Promise<StoreBrandView> {
        return viewOf(await this.connection.getRepository(ctx, StoreBrand).findOne({ where: { channelId }, relations: { logo: true } }));
    }

    async update(ctx: RequestContext, input: UpdateStoreBrandInput): Promise<StoreBrandView> {
        const channel = storeChannelOf(ctx);
        const { logoId, ...fields } = input;
        const parsed = brandSchema.safeParse(fields);
        if (!parsed.success) {
            throw new UserInputError(parsed.error.issues.map(issue => `${issue.path.join('.') || 'brand'}: ${issue.message}`).join('; '));
        }
        if (logoId != null && !(await this.assets.findOne(ctx, logoId))) {
            throw new UserInputError("That logo isn't in the store's Assets");
        }
        const repository = this.connection.getRepository(ctx, StoreBrand);
        await repository.createQueryBuilder().insert().values({ channelId: channel.id }).orIgnore().execute();
        const stored = await repository
            .createQueryBuilder('brand')
            .setLock('pessimistic_write')
            .where('brand.channelId = :channelId', { channelId: channel.id })
            .getOneOrFail();
        const before = flat(stored);
        for (const field of FIELDS) {
            if (parsed.data[field] !== undefined) stored[field] = parsed.data[field] ?? null;
        }
        if (logoId !== undefined) stored.logoId = logoId;
        await repository.save(stored);
        const changes = changesBetween(before, flat(stored), [...FIELDS, 'logoId']);
        if (Object.keys(changes).length) {
            await this.eventBus.publish(new StorefrontSettingsEvent(ctx, channel, 'brand', changes, ctx.activeUserId));
        }
        return this.forStore(ctx, channel.id);
    }

    async forDesigns(ctx: RequestContext): Promise<Brand> {
        const brand = await this.forStore(ctx);
        return Object.fromEntries(FIELDS.flatMap(field => (brand[field] ? [[field, brand[field]]] : [])));
    }
}
