import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import type { EventEnvelope, EventPayload } from '@endofszn/messaging-contract';
import {
    Administrator,
    Channel,
    EntityHydrator,
    EventBus,
    Fulfillment,
    FulfillmentStateTransitionEvent,
    ID,
    Order,
    OrderStateTransitionEvent,
    RequestContext,
    TransactionalConnection,
} from '@vendure/core';
import { ASSISTANT_STRATEGY } from '../../assistant/services/assistant-session.service';
import { StorefrontSettingsEvent } from '../../checkout/checkout.events';
import { CardPaymentAttentionEvent } from '../../payments/payments.events';
import { OrderStatusService } from '../../checkout/services/order-status.service';
import { StoreCheckoutSettingsService } from '../../checkout/services/store-checkout-settings.service';
import { storefrontUrlFor, StoreDomainService } from '../../stores/services/store-domain.service';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { StoreEvent } from '../../stores/store.events';
import { SHIPMENT_EVENTS, shipmentComplete, type ShipmentEventType } from '../../shipments/progress';
import { carrierShown, trackingNumberShown, trackingUrlOf } from '../../shipments/tracking';
import { StoreInvitationEvent } from '../../team/team.events';
import { MessagingOutboxService } from '../outbox/messaging-outbox.service';

const PLACED = new Set(['PaymentAuthorized', 'PaymentSettled']);
const ASSET_BASE = () => `${(process.env.COMMERCE_PUBLIC_URL ?? `http://localhost:${process.env.COMMERCE_PORT ?? 3101}`).replace(/\/$/, '')}/media/`;

const money = (amount: number, currency: string) => ({ amount: Math.round(amount), currency });

/** The order's line as emails show it: product, options, quantity and picture. */
function lineView(line: Order['lines'][number], quantity: number) {
    return {
        name: line.productVariant.product?.name ?? line.productVariant.name,
        variant: line.productVariant.options?.length ? line.productVariant.options.map(option => option.name).join(' / ') : null,
        quantity,
        image: line.featuredAsset?.preview ? `${ASSET_BASE()}${line.featuredAsset.preview}?w=112&h=112&mode=crop` : null,
    };
}

function addressLines(order: Order): string[] | null {
    const address = order.shippingAddress;
    return address?.streetLine1
        ? [address.fullName, address.streetLine1, address.streetLine2, [address.city, address.province, address.postalCode].filter(Boolean).join(' '), address.country].filter((line): line is string => Boolean(line))
        : null;
}

const shopperEmail = (order: Order) => (order.customFields as { checkoutEmail?: string | null }).checkoutEmail || order.customer?.emailAddress;

/**
 * Turns commerce's own events into messaging events, written to the outbox by blocking event handlers, which run in
 * the publisher's transaction: an order and its "order paid" event are saved together or not at all. Handlers on
 * changes that matter (an order paid, a store made or changed) only insert a row; the payload, which reads the order's
 * lines, links and the store's details, is built by the outbox's delivery job after the commit, so a failure there is
 * retried and can never undo the change.
 *
 * A store's update is published after its transaction commits, so its row is written just after the change. If that
 * write ever failed, messaging still catches up: names and reply-to are read from commerce at every send, and a sending
 * domain that no longer matches the store's address is brought in line the next time the store sends.
 */
@Injectable()
export class MessagingProducers implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private outbox: MessagingOutboxService,
        private connection: TransactionalConnection,
        private hydrator: EntityHydrator,
        private orderStatus: OrderStatusService,
        private domains: StoreDomainService,
        private checkoutSettings: StoreCheckoutSettingsService,
    ) {}

    onApplicationBootstrap(): void {
        this.outbox.registerBuilder('order.paid', (ctx, input) => this.orderPaid(ctx, input.orderId as ID));
        for (const { type } of Object.values(SHIPMENT_EVENTS)) {
            this.outbox.registerBuilder(type, (ctx, input) => this.shipment(ctx, type, input.fulfillmentId as ID));
        }
        this.outbox.registerBuilder('store.created', async (ctx, input) => {
            const owner = await this.person(ctx, input.ownerUserId as ID);
            return owner ? { store: await this.profile(ctx, ctx.channel), owner } : null;
        });
        this.outbox.registerBuilder('store.updated', async ctx => ({ store: await this.profile(ctx, ctx.channel) }));

        this.eventBus.registerBlockingEventHandler({
            event: OrderStateTransitionEvent,
            id: 'messaging-order-paid',
            handler: async event => {
                if (event.fromState !== 'ArrangingPayment' || !PLACED.has(event.toState) || !event.order.customerId) return;
                const order = event.order;
                await this.outbox.writeLater(event.ctx, { type: 'order.paid', store: event.ctx.channel.code, actor: { kind: 'shopper', userId: null, name: null }, subject: { kind: 'order', id: String(order.id) } }, 'order.paid', {
                    orderId: order.id,
                });
            },
        });
        this.eventBus.registerBlockingEventHandler({
            event: FulfillmentStateTransitionEvent,
            id: 'messaging-order-shipment',
            handler: async event => {
                const shipment = SHIPMENT_EVENTS[event.toState as keyof typeof SHIPMENT_EVENTS];
                if (!shipment || event.fromState === event.toState) return;
                const fulfillment = await this.connection
                    .getRepository(event.ctx, Fulfillment)
                    .findOne({ where: { id: event.fulfillment.id }, relations: { orders: true }, select: { id: true, orders: { id: true } } });
                const orderId = fulfillment?.orders[0]?.id;
                if (!orderId) return;
                await this.outbox.writeLater(
                    event.ctx,
                    { type: shipment.type, store: event.ctx.channel.code, actor: await this.actorOf(event.ctx, event.ctx.activeUserId), subject: { kind: 'order', id: String(orderId) } },
                    shipment.type,
                    { fulfillmentId: event.fulfillment.id },
                );
            },
        });
        this.eventBus.registerBlockingEventHandler({
            event: CardPaymentAttentionEvent,
            id: 'messaging-payment-attention',
            handler: async event => {
                await this.outbox.write(event.ctx, {
                    type: 'payment.attention',
                    store: event.ctx.channel.code,
                    actor: { kind: 'system', userId: null, name: null },
                    subject: { kind: 'order', id: String(event.order.id) },
                    payload: {
                        order: { id: String(event.order.id), code: event.order.code },
                        paymentId: event.paymentIntentId,
                        amount: money(event.amount, event.currency.toUpperCase()),
                        reason: event.reason,
                    },
                });
            },
        });
        this.eventBus.registerBlockingEventHandler({
            event: StoreInvitationEvent,
            id: 'messaging-team-invitation',
            handler: async event => {
                if (event.type !== 'sent') return;
                await this.outbox.write(event.ctx, {
                    type: 'team.invitation',
                    store: event.store.code,
                    actor: await this.actorOf(event.ctx, event.actorUserId),
                    subject: { kind: 'invitation', id: String(event.invitation.id) },
                    payload: { email: event.invitation.emailAddress, storeName: event.email.storeName, inviterName: event.email.inviterName, link: event.email.link },
                });
            },
        });
        this.eventBus.registerBlockingEventHandler({
            event: StoreEvent,
            id: 'messaging-store',
            handler: async event => {
                if (event.type === 'created') {
                    if (!event.actorUserId) return;
                    const ownerUserId = String(event.actorUserId);
                    await this.outbox.writeLater(
                        event.ctx,
                        { type: 'store.created', store: event.store.code, actor: { kind: 'person', userId: ownerUserId, name: null }, subject: { kind: 'store', id: event.store.code } },
                        'store.created',
                        { ownerUserId },
                    );
                } else if (['name', 'address'].some(field => field in event.changes)) {
                    await this.storeUpdated(event.ctx, event.store, event.actorUserId);
                }
            },
        });
        this.eventBus.registerBlockingEventHandler({
            event: StorefrontSettingsEvent,
            id: 'messaging-support-email',
            handler: async event => {
                if (event.area === 'checkout' && 'supportEmail' in (event.changes ?? {})) await this.storeUpdated(event.ctx, event.store, event.actorUserId);
            },
        });
    }

    /** The order paid event's payload, built after the payment committed; null when there's nobody to email. */
    private async orderPaid(ctx: RequestContext, orderId: ID): Promise<EventPayload<'order.paid'> | null> {
        const order = await this.connection.getRepository(ctx, Order).findOne({ where: { id: orderId } });
        if (!order) return null;
        await this.hydrator.hydrate(ctx, order, {
            relations: ['customer', 'lines.featuredAsset', 'lines.productVariant.product', 'lines.productVariant.options', 'shippingLines'],
        });
        const currency = order.currencyCode;
        const email = shopperEmail(order);
        if (!email) return null;
        return {
            order: {
                id: String(order.id),
                code: order.code,
                placedAt: (order.orderPlacedAt ?? new Date()).toISOString(),
                lines: order.lines.map(line => ({ ...lineView(line, line.quantity), total: money(line.discountedLinePriceWithTax, currency) })),
                discounts: order.discounts.map(discount => ({ description: discount.description, amount: money(discount.amountWithTax, currency) })),
                subtotal: money(order.subTotal, currency),
                shipping: money(order.shippingWithTax, currency),
                tax: money(order.totalWithTax - order.total, currency),
                total: money(order.totalWithTax, currency),
                statusUrl: await this.orderStatus.statusUrl(ctx, order.code),
                shippingAddress: addressLines(order),
            },
            customer: { email, firstName: order.customer?.firstName || null },
        };
    }

    /**
     * A shipped or delivered event's payload, built after the change committed: the shipment's carrier, tracking and
     * items, and whether the whole order has now got that far. Null when there's nobody to email.
     */
    private async shipment(ctx: RequestContext, type: ShipmentEventType, fulfillmentId: ID): Promise<EventPayload<ShipmentEventType> | null> {
        const fulfillment = await this.connection.getRepository(ctx, Fulfillment).findOne({ where: { id: fulfillmentId }, relations: { lines: true, orders: true } });
        const orderId = fulfillment?.orders[0]?.id;
        if (!fulfillment || !orderId || !fulfillment.lines.length) return null;
        const order = await this.connection.getRepository(ctx, Order).findOne({ where: { id: orderId } });
        if (!order) return null;
        await this.hydrator.hydrate(ctx, order, {
            relations: ['customer', 'lines.featuredAsset', 'lines.productVariant.product', 'lines.productVariant.options', 'fulfillments.lines'],
        });
        const email = shopperEmail(order);
        if (!email) return null;
        const reached = type === 'order.shipped' ? SHIPMENT_EVENTS.Shipped.reached : SHIPMENT_EVENTS.Delivered.reached;
        const lines = fulfillment.lines.flatMap(item => {
            const line = order.lines.find(candidate => String(candidate.id) === String(item.orderLineId));
            return line ? [lineView(line, item.quantity)] : [];
        });
        if (!lines.length) return null;
        return {
            order: { id: String(order.id), code: order.code, statusUrl: await this.orderStatus.statusUrl(ctx, order.code), shippingAddress: addressLines(order) },
            shipment: {
                id: String(fulfillment.id),
                carrier: carrierShown(fulfillment.method),
                trackingNumber: trackingNumberShown(fulfillment.trackingCode),
                trackingUrl: trackingUrlOf(fulfillment.method, fulfillment.trackingCode),
                at: fulfillment.updatedAt.toISOString(),
                lines,
                complete: shipmentComplete(order.lines, order.fulfillments ?? [], reached),
            },
            customer: { email, firstName: order.customer?.firstName || null },
        };
    }

    private async storeUpdated(ctx: RequestContext, store: Channel, actorUserId: ID | undefined): Promise<void> {
        await this.outbox.writeLater(ctx, { type: 'store.updated', store: store.code, actor: await this.actorOf(ctx, actorUserId), subject: { kind: 'store', id: store.code } }, 'store.updated', {});
    }

    private async profile(ctx: RequestContext, store: Channel): Promise<EventPayload<'store.created'>['store']> {
        const address = await this.domains.addressOf(ctx, store.id);
        const settings = await this.checkoutSettings.forStore(ctx, store.id);
        return { code: store.code, name: storeNameOf(store), address, supportEmail: settings.supportEmail ?? null, storefrontUrl: storefrontUrlFor(address) };
    }

    private async person(ctx: RequestContext, userId: ID | undefined): Promise<{ userId: string; email: string; name: string } | null> {
        if (!userId) return null;
        const administrator = await this.connection.getRepository(ctx, Administrator).findOne({ where: { user: { id: userId } }, select: { id: true, firstName: true, lastName: true, emailAddress: true } });
        if (!administrator) return null;
        return { userId: String(userId), email: administrator.emailAddress, name: `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress };
    }

    private async actorOf(ctx: RequestContext, userId: ID | undefined): Promise<EventEnvelope['actor']> {
        const person = await this.person(ctx, userId);
        const assistant = ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY;
        return { kind: person ? (assistant ? 'assistant' : 'person') : 'system', userId: person?.userId ?? null, name: person?.name ?? null };
    }
}
