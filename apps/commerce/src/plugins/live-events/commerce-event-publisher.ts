import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    EventBus,
    ID,
    Logger,
    Order,
    OrderLineEvent,
    OrderStateTransitionEvent,
    Product,
    ProductEvent,
    ProductVariantEvent,
    StockMovementEvent,
    TransactionalConnection,
} from '@vendure/core';
import { In } from 'typeorm';

const LOG = 'LiveEvents';
const CATALOG_SETTLE_MS = 1500;

type CatalogChange = 'product' | 'variant' | 'stock';

/**
 * Turns Vendure's own events into UI events, so a change shows up live no
 * matter where it came from: the storefront, the agent, or the dashboard.
 * The merchant comes from the entity's channels, because a superadmin edit
 * happens in the default channel.
 */
@Injectable()
export class CommerceEventPublisher implements OnApplicationBootstrap {
    private pendingCatalog = new Map<string, { productIds: Set<string>; changes: Set<CatalogChange> }>();

    constructor(
        private eventBus: EventBus,
        private connection: TransactionalConnection,
        private live: LiveEventsService,
    ) {}

    onApplicationBootstrap() {
        this.eventBus.ofType(OrderLineEvent).subscribe(event =>
            this.forOrder(event.order.id, (code, order) =>
                order.customerId
                    ? this.live.publish(`${code}:customer:${order.customerId}`, 'cart.updated', { order_code: order.code })
                    : undefined,
            ),
        );
        this.eventBus.ofType(OrderStateTransitionEvent).subscribe(event =>
            this.forOrder(event.order.id, (code, order) =>
                order.customerId
                    ? this.live.publish(`${code}:customer:${order.customerId}`, 'order.updated', {
                          order_code: order.code,
                          from: event.fromState,
                          to: event.toState,
                      })
                    : undefined,
            ),
        );
        this.eventBus.ofType(ProductEvent).subscribe(event => this.forProducts([event.entity.id], 'product'));
        this.eventBus
            .ofType(ProductVariantEvent)
            .subscribe(event => this.forProducts(event.entity.map(variant => variant.productId), 'variant'));
        this.eventBus.ofType(StockMovementEvent).subscribe(event =>
            this.forProducts(
                event.stockMovements.map(movement => movement.productVariant?.productId).filter((id): id is ID => id != null),
                'stock',
            ),
        );
    }

    private async forOrder(orderId: ID, publish: (code: string, order: Order) => Promise<unknown> | undefined) {
        try {
            const order = await this.connection.rawConnection
                .getRepository(Order)
                .findOne({ where: { id: orderId }, relations: { channels: true } });
            if (!order) {
                return;
            }
            for (const channel of order.channels.filter(c => c.code !== DEFAULT_CHANNEL_CODE)) {
                await publish(channel.code, order);
            }
        } catch (err) {
            Logger.warn(`Could not publish an order event: ${(err as Error).message}`, LOG);
        }
    }

    private async forProducts(productIds: ID[], change: CatalogChange) {
        if (!productIds.length) {
            return;
        }
        try {
            const products = await this.connection.rawConnection
                .getRepository(Product)
                .find({ where: { id: In([...new Set(productIds)]) }, relations: { channels: true } });
            for (const product of products) {
                for (const channel of product.channels.filter(c => c.code !== DEFAULT_CHANNEL_CODE)) {
                    this.queueCatalog(channel.code, change, String(product.id));
                }
            }
        } catch (err) {
            Logger.warn(`Could not publish a catalog event: ${(err as Error).message}`, LOG);
        }
    }

    private queueCatalog(code: string, change: CatalogChange, productId: string) {
        let pending = this.pendingCatalog.get(code);
        if (!pending) {
            pending = { productIds: new Set(), changes: new Set() };
            this.pendingCatalog.set(code, pending);
            setTimeout(() => this.flushCatalog(code), CATALOG_SETTLE_MS);
        }
        pending.productIds.add(productId);
        pending.changes.add(change);
    }

    private flushCatalog(code: string) {
        const pending = this.pendingCatalog.get(code);
        this.pendingCatalog.delete(code);
        if (!pending) {
            return;
        }
        this.live
            .publish(`${code}:catalog`, 'catalog.updated', {
                changes: [...pending.changes],
                product_ids: [...pending.productIds],
            })
            .catch(err => Logger.warn(`Could not publish a catalog event: ${(err as Error).message}`, LOG));
    }
}
