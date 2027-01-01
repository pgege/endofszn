import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Administrator,
    Customer,
    CustomerEvent,
    EventBus,
    ID,
    Logger,
    Order,
    OrderLineEvent,
    OrderStateTransitionEvent,
    Product,
    ProductEvent,
    ProductVariant,
    ProductVariantEvent,
    ProductVariantPriceEvent,
    RequestContext,
    StockMovementEvent,
    TransactionalConnection,
} from '@vendure/core';
import { In } from 'typeorm';
import { DesignActionFinishedEvent, DesignEvent, DesignsUpdatedEvent } from '../designs/designs.events';
import { StoreEvent } from '../stores/store.events';
import { StoreInvitationEvent, StoreMemberEvent } from '../team/team.events';

const LOG = 'LiveEvents';
const CATALOG_SETTLE_MS = 1500;
const ASSISTANT_STRATEGY = 'endofszn-assistant';

type CatalogChange = 'product' | 'variant' | 'price' | 'stock';

interface Actor {
    kind: 'person' | 'assistant' | 'shopper' | 'system';
    user_id?: string;
    name?: string;
}

/**
 * Turns Vendure's own events into UI events, so a change shows up live no
 * matter where it came from: the storefront, the agent, or the dashboard.
 * The merchant comes from the entity's channels, because a superadmin edit
 * happens in the default channel. Each store's team gets `<store>:admin`,
 * with who made the change.
 */
@Injectable()
export class CommerceEventPublisher implements OnApplicationBootstrap {
    private pendingCatalog = new Map<string, { productIds: Set<string>; changes: Set<CatalogChange>; actor: Actor }>();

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
            this.forOrder(event.order.id, async (code, order) => {
                const data = { order_id: String(order.id), order_code: order.code, from: event.fromState, to: event.toState };
                if (order.customerId) {
                    await this.live.publish(`${code}:customer:${order.customerId}`, 'order.updated', data);
                }
                await this.live.publish(`${code}:admin`, 'order.updated', { ...data, actor: await this.actorOf(event.ctx) });
            }),
        );
        this.eventBus.ofType(ProductEvent).subscribe(event => this.forProducts(event.ctx, [event.entity.id], 'product'));
        this.eventBus
            .ofType(ProductVariantEvent)
            .subscribe(event => this.forProducts(event.ctx, event.entity.map(variant => variant.productId), 'variant'));
        this.eventBus.ofType(ProductVariantPriceEvent).subscribe(event => this.forPrices(event.ctx, event.entity.map(price => price.id)));
        this.eventBus.ofType(StockMovementEvent).subscribe(event =>
            this.forProducts(
                event.ctx,
                event.stockMovements.map(movement => movement.productVariant?.productId).filter((id): id is ID => id != null),
                'stock',
            ),
        );
        this.eventBus.ofType(CustomerEvent).subscribe(event => this.forCustomer(event.ctx, event.entity.id));
        this.eventBus.ofType(StoreEvent).subscribe(event =>
            this.toTeam(event.ctx, event.store.code, 'store.updated', { changes: Object.keys(event.changes) }),
        );
        this.eventBus.ofType(StoreMemberEvent).subscribe(event => this.toTeam(event.ctx, event.store.code, 'team.updated', { change: event.type }));
        this.eventBus
            .ofType(DesignEvent)
            .subscribe(event =>
                this.toTeam(event.ctx, event.store.code, 'design.updated', {
                    design: event.design.id,
                    change: event.action,
                    version: event.details.version ?? null,
                    changeRequest: event.details.changeRequest ?? null,
                    // The design page follows the assistant's change request when the person is watching.
                    byAssistant: event.details.origin ? event.details.origin.source === 'assistant' : event.ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY,
                }),
            );
        // A finished preview build, or a draft's checks starting or ending: open design pages ask again (no toast: nobody
        // changed anything).
        this.eventBus.ofType(DesignsUpdatedEvent).subscribe(event => this.toTeam(event.ctx, event.store.code, 'design.updated', { design: null, change: event.change }));
        // A background merge, publish or check finished: the page that started it asks for the result (no toast here;
        // the merge or publish itself arrives as its own design.updated).
        this.eventBus.ofType(DesignActionFinishedEvent).subscribe(event => this.toTeam(event.ctx, event.store.code, 'design.updated', { design: event.design, change: 'action', action: event.action }));
        this.eventBus
            .ofType(StoreInvitationEvent)
            .subscribe(event => this.toTeam(event.ctx, event.store.code, 'team.updated', { change: `invitation-${event.type}` }));
    }

    private async actorOf(ctx: RequestContext): Promise<Actor> {
        if (ctx.apiType === 'shop') {
            return { kind: 'shopper' };
        }
        const userId = ctx.req ? ctx.activeUserId : undefined;
        if (userId == null) {
            return { kind: 'system' };
        }
        const administrator = await this.connection.rawConnection
            .getRepository(Administrator)
            .findOne({ where: { user: { id: userId } }, select: { id: true, firstName: true, lastName: true } });
        const name = administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() : undefined;
        const kind = ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY ? 'assistant' : 'person';
        return { kind, user_id: String(userId), name };
    }

    private async toTeam(ctx: RequestContext, code: string, type: string, data: Record<string, unknown>) {
        try {
            await this.live.publish(`${code}:admin`, type, { ...data, actor: await this.actorOf(ctx) });
        } catch (err) {
            Logger.warn(`Could not publish a ${type} event: ${(err as Error).message}`, LOG);
        }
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

    private async forCustomer(ctx: RequestContext, customerId: ID) {
        try {
            const customer = await this.connection.rawConnection
                .getRepository(Customer)
                .findOne({ where: { id: customerId }, relations: { channels: true } });
            const actor = await this.actorOf(ctx);
            for (const channel of customer?.channels.filter(c => c.code !== DEFAULT_CHANNEL_CODE) ?? []) {
                await this.live.publish(`${channel.code}:admin`, 'customer.updated', { customer_id: String(customerId), actor });
            }
        } catch (err) {
            Logger.warn(`Could not publish a customer event: ${(err as Error).message}`, LOG);
        }
    }

    private async forPrices(ctx: RequestContext, priceIds: ID[]) {
        if (!priceIds.length) {
            return;
        }
        const rows: Array<{ variantId: ID }> = await this.connection.rawConnection.query(
            'SELECT "variantId" FROM "product_variant_price" WHERE "id" = ANY($1)',
            [priceIds],
        );
        const variants = rows.length
            ? await this.connection.rawConnection
                  .getRepository(ProductVariant)
                  .find({ where: { id: In(rows.map(row => row.variantId)) }, select: { id: true, productId: true } })
            : [];
        await this.forProducts(
            ctx,
            variants.map(variant => variant.productId),
            'price',
        );
    }

    private async forProducts(ctx: RequestContext, productIds: ID[], change: CatalogChange) {
        if (!productIds.length) {
            return;
        }
        try {
            const actor = await this.actorOf(ctx);
            const products = await this.connection.rawConnection
                .getRepository(Product)
                .find({ where: { id: In([...new Set(productIds)]) }, relations: { channels: true } });
            for (const product of products) {
                for (const channel of product.channels.filter(c => c.code !== DEFAULT_CHANNEL_CODE)) {
                    this.queueCatalog(channel.code, change, String(product.id), actor);
                }
            }
        } catch (err) {
            Logger.warn(`Could not publish a catalog event: ${(err as Error).message}`, LOG);
        }
    }

    private queueCatalog(code: string, change: CatalogChange, productId: string, actor: Actor) {
        let pending = this.pendingCatalog.get(code);
        if (!pending) {
            pending = { productIds: new Set(), changes: new Set(), actor };
            this.pendingCatalog.set(code, pending);
            setTimeout(() => this.flushCatalog(code), CATALOG_SETTLE_MS);
        }
        pending.productIds.add(productId);
        pending.changes.add(change);
        if (actor.kind !== 'system') {
            pending.actor = actor;
        }
    }

    private flushCatalog(code: string) {
        const pending = this.pendingCatalog.get(code);
        this.pendingCatalog.delete(code);
        if (!pending) {
            return;
        }
        const data = { changes: [...pending.changes], product_ids: [...pending.productIds] };
        Promise.all([
            this.live.publish(`${code}:catalog`, 'catalog.updated', data),
            this.live.publish(`${code}:admin`, 'catalog.updated', { ...data, actor: pending.actor }),
        ]).catch(err => Logger.warn(`Could not publish a catalog event: ${(err as Error).message}`, LOG));
    }
}
