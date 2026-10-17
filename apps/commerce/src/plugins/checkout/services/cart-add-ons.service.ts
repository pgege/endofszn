import { Injectable } from '@nestjs/common';
import {
    ActiveOrderService,
    Asset,
    CollectionService,
    ID,
    OrderService,
    ProductService,
    ProductVariant,
    ProductVariantService,
    RequestContext,
    Translated,
} from '@vendure/core';
import { CartSettingsView } from './store-cart-settings.service';

export interface CartAddOnView {
    productId: ID;
    productVariantId: ID | null;
    name: string;
    slug: string;
    featuredAsset: Asset | null;
    price: number;
    currencyCode: string;
}

const RELATIONS = ['featuredAsset'] as const;

@Injectable()
export class CartAddOnsService {
    constructor(
        private activeOrders: ActiveOrderService,
        private orders: OrderService,
        private variants: ProductVariantService,
        private products: ProductService,
        private collections: CollectionService,
    ) {}

    async forCart(ctx: RequestContext, settings: CartSettingsView): Promise<CartAddOnView[]> {
        if (settings.addOnSource === 'NONE') {
            return [];
        }
        const active = ctx.session ? await this.activeOrders.getActiveOrder(ctx, undefined) : undefined;
        const order = active ? await this.orders.findOne(ctx, active.id, ['lines', 'lines.productVariant']) : undefined;
        const inCart = new Set((order?.lines ?? []).map(line => String(line.productVariant.productId)));
        const candidates: Array<Translated<ProductVariant>> = [];
        const wanted = settings.addOnMax * 3;
        const distinct = () => new Set(candidates.map(variant => String(variant.productId)).filter(id => !inCart.has(id))).size;
        if (settings.addOnSource === 'CHOSEN') {
            for (const productId of settings.addOnProductIds) {
                if (inCart.has(String(productId))) continue;
                candidates.push(...(await this.variants.getVariantsByProductId(ctx, productId, { filter: { enabled: { eq: true } } }, [...RELATIONS])).items);
            }
        } else {
            const collectionIds = settings.addOnSource === 'COLLECTION' ? [settings.addOnCollectionId].filter((id): id is string => !!id) : await this.relatedCollections(ctx, [...inCart]);
            for (const collectionId of collectionIds) {
                const found = await this.variants.getVariantsByCollectionId(ctx, collectionId, { take: 40, filter: { enabled: { eq: true } } }, [...RELATIONS]);
                candidates.push(...found.items);
                if (distinct() >= wanted) break;
            }
        }
        const byProduct = new Map<string, Array<Translated<ProductVariant>>>();
        for (const variant of candidates) {
            const productId = String(variant.productId);
            if (inCart.has(productId)) continue;
            byProduct.set(productId, [...(byProduct.get(productId) ?? []), variant]);
        }
        if (!byProduct.size) {
            return [];
        }
        const products = new Map(
            (await this.products.findByIds(ctx, [...byProduct.keys()], ['featuredAsset'])).map(product => [String(product.id), product]),
        );
        const addOns: CartAddOnView[] = [];
        for (const [productId, variants] of byProduct) {
            const product = products.get(productId);
            if (!product?.enabled || product.deletedAt) continue;
            const saleable = [];
            for (const variant of variants) {
                if ((await this.variants.getSaleableStockLevel(ctx, variant)) > 0) saleable.push(variant);
            }
            if (!saleable.length) continue;
            const cheapest = saleable.reduce((low, variant) => (variant.price < low.price ? variant : low));
            addOns.push({
                productId,
                productVariantId: variants.length === 1 ? cheapest.id : null,
                name: product.name,
                slug: product.slug,
                featuredAsset: product.featuredAsset ?? cheapest.featuredAsset ?? null,
                price: cheapest.price,
                currencyCode: cheapest.currencyCode,
            });
            if (addOns.length >= settings.addOnMax) break;
        }
        return addOns;
    }

    private async relatedCollections(ctx: RequestContext, productIds: string[]): Promise<ID[]> {
        const ids = new Set<string>();
        for (const productId of productIds.slice(0, 3)) {
            for (const collection of await this.collections.getCollectionsByProductId(ctx, productId, true)) {
                ids.add(String(collection.id));
            }
        }
        return [...ids];
    }
}
