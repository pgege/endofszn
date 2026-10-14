import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { SortOrder } from '@vendure/common/lib/generated-types';
import { ToolInputOf } from '@endofszn/service-kit';
import {
    ActiveOrderService,
    CollectionService,
    CustomerService,
    idsAreEqual,
    isGraphQlErrorResult,
    Order,
    OrderService,
    ProductOptionGroup,
    ProductService,
    ProductVariant,
    ProductVariantService,
    RequestContext,
    TransactionalConnection,
    translateDeep,
} from '@vendure/core';
// Not re-exported from the package root; this is the class DefaultSearchPlugin registers.
import { FulltextSearchService } from '@vendure/core/dist/plugin/default-search-plugin/fulltext-search.service';
import { In } from 'typeorm';
import { addToCart, getOrder, getProduct, listOrders, searchProducts, updateCartLine } from './tools';

const CART_RELATIONS = ['lines', 'lines.productVariant', 'lines.productVariant.options', 'lines.productVariant.product'] as const;

const money = (minor: number) => Math.round(minor) / 100;

// DefaultSearchPlugin adds these when indexStockStatus is on; the generated types omit them.
type StockAwareSearchInput = Parameters<FulltextSearchService['search']>[1] & { inStock?: boolean };
type StockAwareSearchItem = { inStock?: boolean };
type GroupCodes = Map<string, string>;

function plainText(html: string | undefined, max = 400): string {
    const text = (html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function optionsOf(variant: ProductVariant, groups: GroupCodes): Record<string, string> {
    return Object.fromEntries(
        (variant.options ?? []).map(option => [groups.get(String(option.groupId)) ?? String(option.groupId), option.name]),
    );
}

/**
 * The shopper's agent tools, built on Vendure's own services so they share the
 * storefront's cart, prices, stock and channel rules. Prices are before tax,
 * as the store shows them; tax is added at checkout.
 */
@Injectable()
export class ShopperToolsService {
    private fulltextSearch?: FulltextSearchService;

    constructor(
        private moduleRef: ModuleRef,
        private connection: TransactionalConnection,
        private productService: ProductService,
        private variantService: ProductVariantService,
        private collectionService: CollectionService,
        private activeOrderService: ActiveOrderService,
        private orderService: OrderService,
        private customerService: CustomerService,
    ) {}

    async searchProducts(ctx: RequestContext, input: ToolInputOf<typeof searchProducts>) {
        const searchInput: StockAwareSearchInput = {
            term: input.query,
            collectionSlug: input.collection,
            inStock: input.in_stock_only ? true : undefined,
            groupByProduct: true,
            take: input.take,
            skip: input.skip,
            ...(input.max_price ? { priceRange: { min: 0, max: Math.round(input.max_price * 100) } } : {}),
        };
        const result = await this.search().search(ctx, searchInput, true);
        const total = Number(result.totalItems);
        const next = input.skip + input.take;
        return {
            total,
            next_skip: next < total ? next : null,
            products: result.items.map(item => {
                const price = item.price as { min?: number; max?: number; value?: number };
                return {
                    slug: item.slug,
                    name: item.productName,
                    summary: plainText(item.description, 160),
                    price_from: money(price.min ?? price.value ?? 0),
                    price_to: money(price.max ?? price.value ?? 0),
                    currency: item.currencyCode,
                    in_stock: (item as StockAwareSearchItem).inStock ?? null,
                    image: item.productAsset?.preview ?? null,
                };
            }),
        };
    }

    async getProduct(ctx: RequestContext, input: ToolInputOf<typeof getProduct>) {
        const product = await this.productService.findOneBySlug(ctx, input.slug, ['featuredAsset']);
        if (!product || !product.enabled) {
            return { found: false, message: `No product with the slug "${input.slug}" in this store` };
        }
        const variants = (await this.variantService.getVariantsByProductId(ctx, product.id, { take: 100 }, ['options'])).items.filter(
            variant => variant.enabled,
        );
        const groups = await this.groupCodes(ctx, variants);
        return {
            found: true,
            product: {
                slug: product.slug,
                name: product.name,
                description: plainText(product.description),
                image: product.featuredAsset?.preview ?? null,
                variants: await Promise.all(
                    variants.map(async variant => {
                        const stock = await this.variantService.getSaleableStockLevel(ctx, variant);
                        return {
                            variant_id: String(variant.id),
                            sku: variant.sku,
                            options: optionsOf(variant, groups),
                            price: money(variant.price),
                            currency: variant.currencyCode,
                            in_stock: stock > 0,
                            available: Math.max(0, Math.min(stock, 50)),
                        };
                    }),
                ),
            },
        };
    }

    async listCollections(ctx: RequestContext) {
        const collections = await this.collectionService.findAll(ctx, { take: 100 });
        return {
            collections: collections.items
                .filter(collection => !collection.isPrivate)
                .map(collection => ({ slug: collection.slug, name: collection.name })),
        };
    }

    async getCart(ctx: RequestContext) {
        return this.cart(ctx, await this.activeOrderService.getActiveOrder(ctx, undefined));
    }

    addToCart(ctx: RequestContext, input: ToolInputOf<typeof addToCart>) {
        return this.connection.withTransaction(ctx, async tx => {
            const order = await this.activeOrderService.getActiveOrder(tx, undefined, true);
            const result = await this.orderService.addItemToOrder(tx, order.id, input.variant_id, input.quantity);
            if (isGraphQlErrorResult(result)) {
                return { ok: false, message: result.message, cart: await this.cart(tx, order) };
            }
            return { ok: true, cart: await this.cart(tx, result) };
        });
    }

    updateCartLine(ctx: RequestContext, input: ToolInputOf<typeof updateCartLine>) {
        return this.connection.withTransaction(ctx, async tx => {
            const order = await this.activeOrderService.getActiveOrder(tx, undefined);
            if (!order) {
                return { ok: false, message: 'The cart is empty', cart: await this.cart(tx, undefined) };
            }
            const result =
                input.quantity === 0
                    ? await this.orderService.removeItemFromOrder(tx, order.id, input.line_id)
                    : await this.orderService.adjustOrderLine(tx, order.id, input.line_id, input.quantity);
            if (isGraphQlErrorResult(result)) {
                return { ok: false, message: result.message, cart: await this.cart(tx, order) };
            }
            return { ok: true, cart: await this.cart(tx, result) };
        });
    }

    async listOrders(ctx: RequestContext, input: ToolInputOf<typeof listOrders>) {
        const customer = await this.customer(ctx);
        if (!customer) {
            return { total: 0, orders: [] };
        }
        const orders = await this.orderService.findByCustomerId(ctx, customer.id, {
            take: input.take,
            skip: input.skip,
            sort: { orderPlacedAt: SortOrder.DESC },
            filter: { active: { eq: false } },
        });
        return {
            total: orders.totalItems,
            orders: orders.items.map(order => ({
                code: order.code,
                status: order.state,
                placed_at: order.orderPlacedAt ?? null,
                items: order.totalQuantity,
                total_paid: money(order.totalWithTax),
                currency: order.currencyCode,
            })),
        };
    }

    async getOrder(ctx: RequestContext, input: ToolInputOf<typeof getOrder>) {
        const [order, customer] = await Promise.all([
            this.orderService.findOneByCode(ctx, input.code, [...CART_RELATIONS, 'fulfillments']),
            this.customer(ctx),
        ]);
        if (!order || !customer || !idsAreEqual(order.customerId, customer.id) || order.active) {
            return { found: false, message: `No placed order ${input.code} on this account` };
        }
        return {
            found: true,
            order: {
                code: order.code,
                status: order.state,
                placed_at: order.orderPlacedAt ?? null,
                lines: await this.lines(ctx, order),
                shipping: money(order.shipping),
                total_paid: money(order.totalWithTax),
                currency: order.currencyCode,
                shipments: (order.fulfillments ?? []).map(fulfillment => ({
                    status: fulfillment.state,
                    method: fulfillment.method,
                    tracking_code: fulfillment.trackingCode || null,
                })),
            },
        };
    }

    /** Lives in DefaultSearchPlugin's module, which does not export it. */
    private search(): FulltextSearchService {
        this.fulltextSearch ??= this.moduleRef.get(FulltextSearchService, { strict: false });
        return this.fulltextSearch;
    }

    private customer(ctx: RequestContext) {
        return ctx.activeUserId ? this.customerService.findOneByUserId(ctx, ctx.activeUserId) : Promise.resolve(undefined);
    }

    private async groupCodes(ctx: RequestContext, variants: ProductVariant[]): Promise<GroupCodes> {
        const ids = [...new Set(variants.flatMap(variant => (variant.options ?? []).map(option => option.groupId)))];
        if (!ids.length) {
            return new Map();
        }
        const groups = await this.connection
            .getRepository(ctx, ProductOptionGroup)
            .find({ where: { id: In(ids) }, relations: { translations: true } });
        return new Map(
            groups.map(group => {
                const translation =
                    group.translations.find(t => t.languageCode === ctx.languageCode) ?? group.translations[0];
                return [String(group.id), (translation?.name ?? group.code).toLowerCase()];
            }),
        );
    }

    private async cart(ctx: RequestContext, order: Order | undefined) {
        const full = order ? await this.orderService.findOne(ctx, order.id, [...CART_RELATIONS]) : undefined;
        if (!full) {
            return { order_code: null, lines: [], total_quantity: 0, subtotal: 0, currency: ctx.channel.defaultCurrencyCode };
        }
        return {
            order_code: full.code,
            lines: await this.lines(ctx, full),
            total_quantity: full.totalQuantity,
            subtotal: money(full.subTotal),
            subtotal_with_tax: money(full.subTotalWithTax),
            currency: full.currencyCode,
        };
    }

    private async lines(ctx: RequestContext, order: Order) {
        // An order's nested product and options are not translated, so load the
        // line variants with their translations to name them.
        const variants = order.lines.length
            ? await this.connection.getRepository(ctx, ProductVariant).find({
                  where: { id: In(order.lines.map(line => line.productVariantId)) },
                  relations: { translations: true, options: { translations: true }, product: { translations: true } },
              })
            : [];
        const translated = new Map(
            variants.map(variant => [String(variant.id), translateDeep(variant, ctx.languageCode, ['options', 'product'])]),
        );
        const groups = await this.groupCodes(ctx, [...translated.values()]);
        return order.lines.map(line => {
            const variant = translated.get(String(line.productVariantId)) ?? line.productVariant;
            return {
                line_id: String(line.id),
                variant_id: String(line.productVariantId),
                product: variant.product?.name ?? variant.name,
                options: optionsOf(variant, groups),
                quantity: line.quantity,
                unit_price: money(line.unitPrice),
                line_total: money(line.linePrice),
            };
        });
    }
}
