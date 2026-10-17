import { Injectable } from '@nestjs/common';
import { CollectionService, EventBus, ID, idsAreEqual, ProductService, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { StorefrontSettingsEvent } from '../checkout.events';
import { CartAddBehaviour, CartAddOnSource, CartLink, CartMode, FreeShippingThreshold, StoreCartSettings } from '../entities/store-cart-settings.entity';
import { changesBetween, oneOf, optionalText, requiredText } from './settings-input';
import { storeChannelOf } from './store-checkout-settings.service';

const MODES: CartMode[] = ['DRAWER', 'PAGE', 'BOTH'];
const ADD_BEHAVIOURS: CartAddBehaviour[] = ['OPEN_DRAWER', 'NOTICE', 'NOTHING'];
const ADD_ON_SOURCES: CartAddOnSource[] = ['NONE', 'COLLECTION', 'RELATED', 'CHOSEN'];

export const CART_SETTING_FIELDS = [
    'mode',
    'onAdd',
    'freeShippingThresholds',
    'addOnSource',
    'addOnCollectionId',
    'addOnProductIds',
    'addOnMax',
    'addOnLabel',
    'wallets',
    'discountCode',
    'orderNotes',
    'trustLine',
    'emptyCartLinks',
] as const;

export type CartSettingsView = Pick<StoreCartSettings, (typeof CART_SETTING_FIELDS)[number]>;
export type UpdateCartSettingsInput = Partial<{ [K in keyof CartSettingsView]: CartSettingsView[K] | null }>;

const DEFAULTS: CartSettingsView = {
    mode: 'BOTH',
    onAdd: 'OPEN_DRAWER',
    freeShippingThresholds: [],
    addOnSource: 'NONE',
    addOnCollectionId: null,
    addOnProductIds: [],
    addOnMax: 3,
    addOnLabel: 'Pairs well with',
    wallets: true,
    discountCode: false,
    orderNotes: false,
    trustLine: null,
    emptyCartLinks: [],
};

function viewOf(settings: CartSettingsView): CartSettingsView {
    return Object.fromEntries(CART_SETTING_FIELDS.map(field => [field, settings[field]])) as CartSettingsView;
}

function thresholdsOf(value: FreeShippingThreshold[] | null | undefined): FreeShippingThreshold[] | undefined {
    if (value == null) return undefined;
    const seen = new Set<string>();
    return value.map(threshold => {
        if (!Number.isInteger(threshold.amount) || threshold.amount < 0) {
            throw new UserInputError('A free-shipping threshold must be a whole amount in minor units, 0 or more');
        }
        if (seen.has(threshold.currencyCode)) {
            throw new UserInputError(`There are two free-shipping thresholds for ${threshold.currencyCode}`);
        }
        seen.add(threshold.currencyCode);
        return { currencyCode: threshold.currencyCode, amount: threshold.amount };
    });
}

function linksOf(value: CartLink[] | null | undefined): CartLink[] | undefined {
    if (value == null) return undefined;
    if (value.length > 4) throw new UserInputError('The empty cart can show up to 4 links');
    return value.map(link => {
        const label = requiredText(link.label, 'A link label', 40) as string;
        const url = link.url?.trim() ?? '';
        const relative = /^\/[^/]/.test(url) || url === '/';
        let absolute = false;
        try {
            absolute = ['https:', 'http:'].includes(new URL(url).protocol);
        } catch {
            absolute = false;
        }
        if (!relative && !absolute) throw new UserInputError(`The link "${label}" must be a page on the store (starting with /) or a full https:// address`);
        return { label, url };
    });
}

@Injectable()
export class StoreCartSettingsService {
    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
        private collections: CollectionService,
        private products: ProductService,
    ) {}

    async forStore(ctx: RequestContext, channelId: ID = ctx.channelId): Promise<CartSettingsView> {
        const stored = await this.connection.getRepository(ctx, StoreCartSettings).findOne({ where: { channelId } });
        return viewOf(stored ?? DEFAULTS);
    }

    async update(ctx: RequestContext, input: UpdateCartSettingsInput): Promise<CartSettingsView> {
        const channel = storeChannelOf(ctx);
        if (input.addOnMax != null && (!Number.isInteger(input.addOnMax) || input.addOnMax < 1 || input.addOnMax > 3)) {
            throw new UserInputError('The cart shows 1 to 3 add-ons');
        }
        const addOnCollectionId = input.addOnCollectionId === undefined ? undefined : input.addOnCollectionId ? String(input.addOnCollectionId) : null;
        if (addOnCollectionId && !(await this.collections.findOne(ctx, addOnCollectionId))) {
            throw new UserInputError("That collection isn't in this store");
        }
        const addOnProductIds = input.addOnProductIds == null ? undefined : [...new Set(input.addOnProductIds.map(String))];
        if (addOnProductIds?.length) {
            if (addOnProductIds.length > 3) throw new UserInputError('Choose up to 3 add-on products');
            const found = await this.products.findByIds(ctx, addOnProductIds);
            if (found.length !== addOnProductIds.length || !addOnProductIds.every(id => found.some(product => idsAreEqual(product.id, id)))) {
                throw new UserInputError("One of those products isn't in this store");
            }
        }
        const patch: UpdateCartSettingsInput = {
            mode: oneOf(input.mode, MODES, 'The cart mode'),
            onAdd: oneOf(input.onAdd, ADD_BEHAVIOURS, 'What happens on add'),
            freeShippingThresholds: thresholdsOf(input.freeShippingThresholds),
            addOnSource: oneOf(input.addOnSource, ADD_ON_SOURCES, 'The add-on source'),
            addOnCollectionId,
            addOnProductIds,
            addOnMax: input.addOnMax ?? undefined,
            addOnLabel: requiredText(input.addOnLabel, 'The add-ons label', 60),
            wallets: input.wallets ?? undefined,
            discountCode: input.discountCode ?? undefined,
            orderNotes: input.orderNotes ?? undefined,
            trustLine: optionalText(input.trustLine, 'The trust line', 200),
            emptyCartLinks: linksOf(input.emptyCartLinks),
        };
        const repository = this.connection.getRepository(ctx, StoreCartSettings);
        await repository.createQueryBuilder().insert().values({ channelId: channel.id, ...DEFAULTS }).orIgnore().execute();
        const stored = await repository
            .createQueryBuilder('settings')
            .setLock('pessimistic_write')
            .where('settings.channelId = :channelId', { channelId: channel.id })
            .getOneOrFail();
        const before = viewOf(stored);
        for (const [field, value] of Object.entries(patch)) {
            if (value !== undefined) {
                (stored as unknown as Record<string, unknown>)[field] = value;
            }
        }
        if (stored.addOnSource === 'COLLECTION' && !stored.addOnCollectionId) {
            throw new UserInputError('Choose the collection the add-ons come from');
        }
        if (stored.addOnSource === 'CHOSEN' && !stored.addOnProductIds.length) {
            throw new UserInputError('Choose the add-on products');
        }
        const after = viewOf(await repository.save(stored));
        const changes = changesBetween(before, after, [...CART_SETTING_FIELDS]);
        if (Object.keys(changes).length) {
            await this.eventBus.publish(new StorefrontSettingsEvent(ctx, channel, 'cart', changes, ctx.activeUserId));
        }
        return after;
    }
}
