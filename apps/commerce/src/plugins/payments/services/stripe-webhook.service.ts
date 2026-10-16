import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import {
    Channel,
    ChannelService,
    HistoryService,
    ID,
    isGraphQlErrorResult,
    Logger,
    Order,
    OrderService,
    Refund,
    RequestContext,
    RequestContextService,
    TransactionalConnection,
} from '@vendure/core';
import type Stripe from 'stripe';
import { StorePaymentAccount } from '../entities/store-payment-account.entity';
import { StripeEvent } from '../entities/stripe-event.entity';
import { StorePaymentsService } from './store-payments.service';
import { StripeCheckoutService } from './stripe-checkout.service';
import { StripeService } from './stripe.service';

const money = (amount: number, currency: string) => `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
const intentIdOf = (value: string | { id: string } | null | undefined) => (typeof value === 'string' ? value : value?.id);

function isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string; driverError?: { code?: string } })?.driverError?.code ?? (error as { code?: string })?.code;
    return code === '23505';
}

@Injectable()
export class StripeWebhookService {
    constructor(
        private connection: TransactionalConnection,
        private stripe: StripeService,
        private payments: StorePaymentsService,
        private checkout: StripeCheckoutService,
        private orderService: OrderService,
        private historyService: HistoryService,
        private channelService: ChannelService,
        private requestContextService: RequestContextService,
    ) {}

    async connect(body: unknown, signature: string | undefined): Promise<void> {
        const secret = this.secret('connect');
        let event: Stripe.Event;
        try {
            event = this.stripe.signatures().webhooks.constructEvent(this.bytes(body), signature ?? '', secret);
        } catch {
            throw new BadRequestException('The signature does not match');
        }
        await this.once(event.id, event.type, event.account ?? null, () => this.handle(event));
    }

    async events(body: unknown, signature: string | undefined): Promise<void> {
        const secret = this.secret('events');
        let notification: Stripe.V2.Core.EventNotification;
        try {
            notification = this.stripe.signatures().parseEventNotification(this.bytes(body), signature ?? '', secret);
        } catch {
            throw new BadRequestException('The signature does not match');
        }
        await this.once(notification.id, notification.type, null, async () => {
            const related = (notification as { related_object?: { id: string; type: string } | null }).related_object;
            if (related?.type === 'v2.core.account') {
                await this.payments.sync(related.id);
            }
        });
    }

    private async handle(event: Stripe.Event): Promise<void> {
        const store = event.account ? await this.storeOf(event.account) : null;
        if (!store) {
            return;
        }
        switch (event.type) {
            case 'payment_intent.succeeded':
            case 'payment_intent.processing':
                return this.paid(store, event.data.object);
            case 'refund.updated':
            case 'refund.failed':
                return this.refundUpdated(store, event.data.object);
            case 'charge.dispute.created':
            case 'charge.dispute.closed':
                return this.dispute(store, event.data.object, event.type === 'charge.dispute.created');
            case 'account.updated':
                await this.payments.sync(event.account as string);
                return;
            default:
                return;
        }
    }

    private async paid(store: RequestContext, intent: Stripe.PaymentIntent): Promise<void> {
        const orderId = await this.orderIdFor(store.channelId, intent.id);
        if (orderId == null) {
            return;
        }
        await this.checkout.withTrustedIntent(intent, () =>
            this.connection.withTransaction(store, async ctx => {
                const order = await this.orderService.findOne(ctx, orderId, ['payments']);
                if (!order) {
                    return;
                }
                const existing = order.payments.find(
                    payment => payment.transactionId === intent.id && (payment.state === 'Authorized' || payment.state === 'Settled'),
                );
                if (existing) {
                    if (existing.state === 'Authorized' && intent.status === 'succeeded') {
                        await this.orderService.settlePayment(ctx, existing.id);
                    }
                    return;
                }
                if (order.state === 'AddingItems') {
                    await this.orderService.transitionToState(ctx, order.id, 'ArrangingPayment');
                }
                const added = await this.orderService.addPaymentToOrder(ctx, order.id, {
                    method: await this.checkout.cardMethodCode(ctx),
                    metadata: { paymentIntentId: intent.id },
                });
                if (isGraphQlErrorResult(added)) {
                    Logger.error(`Card payment ${intent.id} could not be added to order ${order.code}: ${added.message}`, 'Payments');
                    await this.note(ctx, order.id, `Stripe took a card payment of ${money(intent.amount, intent.currency)} (${intent.id}) that could not be added to this order: ${added.message}`);
                }
            }),
        );
    }

    private async refundUpdated(store: RequestContext, refund: Stripe.Refund): Promise<void> {
        const state = refund.status === 'succeeded' ? 'Settled' : refund.status === 'failed' || refund.status === 'canceled' ? 'Failed' : null;
        if (!state) {
            return;
        }
        const row = await this.connection.rawConnection
            .getRepository(Refund)
            .createQueryBuilder('refund')
            .innerJoin('refund.payment', 'payment')
            .innerJoin('payment.order', 'order')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId: store.channelId })
            .where('refund.transactionId = :id', { id: refund.id })
            .getOne();
        if (!row || row.state !== 'Pending') {
            return;
        }
        await this.connection.withTransaction(store, async ctx => {
            const result = await this.orderService.transitionRefundToState(ctx, row.id, state, refund.id);
            if (isGraphQlErrorResult(result)) {
                Logger.error(`Refund ${refund.id} could not move to ${state}: ${result.message}`, 'Payments');
            }
        });
    }

    private async dispute(store: RequestContext, dispute: Stripe.Dispute, opened: boolean): Promise<void> {
        const intentId = intentIdOf(dispute.payment_intent);
        const orderId = intentId ? await this.orderIdFor(store.channelId, intentId) : null;
        if (orderId == null) {
            return;
        }
        const amount = money(dispute.amount, dispute.currency);
        const due = dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000).toISOString().slice(0, 10) : null;
        const outcome = dispute.status === 'won' ? 'was won' : dispute.status === 'lost' ? 'was lost' : 'is closed';
        const note = opened
            ? `The shopper's bank opened a dispute for ${amount} (${dispute.reason.replace(/_/g, ' ')}). Respond in Settings > Payments${due ? ` by ${due}` : ''}.`
            : `The dispute for ${amount} ${outcome}.`;
        await this.connection.withTransaction(store, ctx => this.note(ctx, orderId, note));
    }

    private async note(ctx: RequestContext, orderId: ID, note: string): Promise<void> {
        await this.historyService.createHistoryEntryForOrder({ ctx, orderId, type: HistoryEntryType.ORDER_NOTE, data: { note } }, false);
    }

    private async storeOf(stripeAccountId: string): Promise<RequestContext | null> {
        const account = await this.connection.rawConnection.getRepository(StorePaymentAccount).findOne({ where: { stripeAccountId } });
        const channel = account
            ? await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: account.channelId }, select: { id: true, token: true } })
            : null;
        if (!channel) {
            return null;
        }
        return this.requestContextService.create({ apiType: 'admin', channelOrToken: await this.channelService.getChannelFromToken(channel.token) });
    }

    private async orderIdFor(channelId: ID, intentId: string): Promise<ID | null> {
        const order = await this.connection.rawConnection
            .getRepository(Order)
            .createQueryBuilder('order')
            .select('order.id')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId })
            .where('order.customFieldsStripepaymentintentid = :intentId', { intentId })
            .getOne();
        return order?.id ?? null;
    }

    private async once(eventId: string, type: string, account: string | null, work: () => Promise<void>): Promise<void> {
        const events = this.connection.rawConnection.getRepository(StripeEvent);
        if (await events.exists({ where: { eventId } })) {
            return;
        }
        await work();
        try {
            await events.insert(new StripeEvent({ eventId, type: type.slice(0, 120), account }));
        } catch (error) {
            if (!isUniqueViolation(error)) {
                throw error;
            }
        }
    }

    private secret(kind: 'connect' | 'events'): string {
        const secret = this.stripe.webhookSecret(kind);
        if (!secret) {
            throw new ServiceUnavailableException('Stripe webhooks are not set up');
        }
        return secret;
    }

    private bytes(body: unknown): Buffer {
        if (!Buffer.isBuffer(body)) {
            throw new BadRequestException('Expected the raw request body');
        }
        return body;
    }
}
