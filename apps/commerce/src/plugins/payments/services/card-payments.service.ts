import { Injectable } from '@nestjs/common';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    ActiveOrderService,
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
    UserInputError,
} from '@vendure/core';
import type Stripe from 'stripe';
import { In, IsNull, LessThan, MoreThan, Not } from 'typeorm';
import { CardPaymentIntent, FINAL_INTENT_STATUSES } from '../entities/card-payment-intent.entity';
import { feeAmount, PlatformFeeService } from './platform-fee.service';
import { paymentMethodTypesOf, StorePaymentsService } from './store-payments.service';
import { refundState, StripeCheckoutService } from './stripe-checkout.service';
import { StripeService, stripeMessage } from './stripe.service';

/** Statuses where the shopper has authorised (or Stripe is completing) the payment: it must be recorded or released. */
const HELD = new Set(['requires_capture', 'processing', 'succeeded']);
/** Statuses where the payment is still waiting for the shopper; it can be updated, or cancelled so it can't complete. */
const OPEN = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);
/** How long an abandoned payment stays open before the reconciliation cancels it. */
const ABANDONED_AFTER_MS = 24 * 3_600_000;
/** How long a charged payment that can't be placed is retried before it's refunded. */
const GIVE_UP_AFTER_MS = 3_600_000;
/** How far back the reconciliation looks (card authorisations last at most 7 days). */
const RECONCILE_WINDOW_MS = 8 * 86_400_000;

const money = (amount: number, currency: string) => `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;

export interface StripePaymentIntentView {
    paymentIntentId: string;
    clientSecret: string;
    stripeAccountId: string;
    publishableKey: string;
    paymentMethodCode: string;
}

/** What checkout does next: pay with this card payment, or show the order, already paid by an earlier one. */
export interface CardPaymentStart {
    intent: StripePaymentIntentView | null;
    paidOrderCode: string | null;
}

export interface CardPaymentOutcome {
    placed: boolean;
    orderCode: string;
    message: string | null;
}

/**
 * Card payments for orders, from the payment to the placed order. One path records a payment on its order
 * (`complete`), under a lock on the order, and the browser, Stripe's webhooks, the reconciliation and checkout all use
 * it, so a payment is recorded once whoever arrives first. Payments are only authorised in the browser and charged
 * when they're recorded (the `stripe-card` handler), so a payment that can't be recorded is released: the hold is
 * cancelled and nothing is taken. Every payment made for an order is kept (`CardPaymentIntent`), so none is lost when
 * a cart changes or a tab is left open, and a reconciliation every few minutes settles any that no webhook reported.
 */
@Injectable()
export class CardPaymentService {
    constructor(
        private connection: TransactionalConnection,
        private stripe: StripeService,
        private payments: StorePaymentsService,
        private fees: PlatformFeeService,
        private activeOrders: ActiveOrderService,
        private orderService: OrderService,
        private checkout: StripeCheckoutService,
        private historyService: HistoryService,
        private channelService: ChannelService,
        private requestContextService: RequestContextService,
    ) {}

    /**
     * A card payment for the active order, which must be waiting for payment at the total the shopper saw. A payment
     * the shopper already authorised for this order is recorded instead (the order is then placed), never offered again.
     */
    async start(ctx: RequestContext, expectedTotal: number): Promise<CardPaymentStart | null> {
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        if (!active) {
            throw new UserInputError('There is nothing in the cart to pay for');
        }
        return this.connection.withTransaction(ctx, async tx => {
            const order = await this.locked(tx, active.id);
            if (order.state !== 'ArrangingPayment') {
                throw new UserInputError('Add the address and shipping before paying');
            }
            if (order.totalWithTax !== expectedTotal) {
                throw new UserInputError(`Your total is now ${money(order.totalWithTax, order.currencyCode)}. Check your order, then pay again.`);
            }
            const account = await this.payments.accountFor(tx, tx.channelId);
            if (!this.stripe.configured() || account?.cardPayments !== 'active') {
                return null;
            }
            const paymentMethodCode = await this.checkout.cardMethodCode(tx);
            const amount = order.totalWithTax;
            const currency = order.currencyCode.toLowerCase();
            const fee = feeAmount(amount, await this.fees.forStore(tx, tx.channelId));
            const options = { stripeAccount: account.stripeAccountId };
            const api = this.stripe.api();
            try {
                const earlier = await this.connection
                    .getRepository(tx, CardPaymentIntent)
                    .find({ where: { orderId: Number(order.id), status: Not(In([...FINAL_INTENT_STATUSES])) }, order: { createdAt: 'DESC' } });
                let reusable: Stripe.PaymentIntent | undefined;
                for (const row of earlier) {
                    const intent = await this.remember(tx, await api.paymentIntents.retrieve(row.intentId, {}, options));
                    if (HELD.has(intent.status)) {
                        const outcome = await this.complete(tx, order.id, intent.id);
                        if (outcome.placed) {
                            return { intent: null, paidOrderCode: order.code };
                        }
                    } else if (OPEN.has(intent.status) && !reusable && intent.currency === currency) {
                        reusable = intent;
                    } else if (OPEN.has(intent.status)) {
                        // An older payment for this order: cancelled, so a tab left open can't complete it.
                        await this.remember(tx, await api.paymentIntents.cancel(intent.id, {}, options));
                    }
                }
                let intent = reusable;
                if (intent && (intent.amount !== amount || (intent.application_fee_amount ?? undefined) !== fee)) {
                    intent = await api.paymentIntents.update(intent.id, { amount, application_fee_amount: fee ?? '' }, options);
                }
                if (!intent) {
                    const count = await this.connection.getRepository(tx, CardPaymentIntent).count({ where: { orderId: Number(order.id) } });
                    const suffix = order.code.slice(0, 10);
                    intent = await api.paymentIntents.create(
                        {
                            amount,
                            currency,
                            capture_method: 'manual',
                            allowed_payment_method_types: paymentMethodTypesOf(account),
                            ...(fee ? { application_fee_amount: fee } : {}),
                            ...(/[A-Za-z]/.test(suffix) ? { statement_descriptor_suffix: suffix } : {}),
                            metadata: { order_code: order.code, channel_id: String(tx.channelId) },
                        },
                        // One key per payment for the order (the order is locked, so the count is stable): a retry of
                        // this request returns the same payment, and the next payment for the order is a new one.
                        { ...options, idempotencyKey: `card-payment:${String(order.id)}:${count + 1}` },
                    );
                    await this.connection.getRepository(tx, CardPaymentIntent).insert(
                        new CardPaymentIntent({
                            intentId: intent.id,
                            orderId: Number(order.id),
                            orderCode: order.code,
                            channelId: Number(tx.channelId),
                            stripeAccountId: account.stripeAccountId,
                            amount,
                            currency,
                            status: intent.status,
                        }),
                    );
                }
                await this.remember(tx, intent);
                await this.orderService.updateCustomFields(tx, order.id, { stripePaymentIntentId: intent.id });
                return {
                    intent: {
                        paymentIntentId: intent.id,
                        clientSecret: intent.client_secret as string,
                        stripeAccountId: account.stripeAccountId,
                        publishableKey: this.stripe.publishableKey() as string,
                        paymentMethodCode,
                    },
                    paidOrderCode: null,
                };
            } catch (error) {
                if (error instanceof UserInputError) {
                    throw error;
                }
                throw new UserInputError(stripeMessage(error));
            }
        });
    }

    /** The browser's report that Stripe accepted the card: the payment is recorded and the order placed. */
    async completeForShopper(ctx: RequestContext, intentId: string): Promise<CardPaymentOutcome> {
        const row = await this.connection.getRepository(ctx, CardPaymentIntent).findOne({ where: { intentId, channelId: Number(ctx.channelId) } });
        if (!row) {
            throw new UserInputError('That card payment could not be found');
        }
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        // The session's own cart, or (already placed by a webhook) the order the session just paid for.
        if (active && Number(active.id) !== row.orderId) {
            throw new UserInputError('That card payment belongs to a different order');
        }
        return this.complete(ctx, row.orderId, intentId);
    }

    /**
     * Records a card payment on its order and places it, once, under a lock on the order. A payment that can't be
     * recorded (the order changed, or was already paid) is released: its hold cancelled, or refunded if it was charged.
     */
    async complete(ctx: RequestContext, orderId: ID, intentId: string): Promise<CardPaymentOutcome> {
        return this.connection.withTransaction(ctx, async tx => {
            const locked = await this.locked(tx, orderId);
            const order = (await this.orderService.findOne(tx, locked.id, ['payments'])) as Order;
            const row = await this.connection.getRepository(tx, CardPaymentIntent).findOne({ where: { intentId, orderId: Number(order.id) } });
            if (!row) {
                return { placed: false, orderCode: order.code, message: 'That card payment belongs to a different order' };
            }
            const onOrder = order.payments.find(payment => payment.transactionId === intentId && (payment.state === 'Authorized' || payment.state === 'Settled'));
            if (onOrder?.state === 'Settled') {
                await this.setStatus(tx, intentId, 'recorded');
                return { placed: true, orderCode: order.code, message: null };
            }
            const intent = await this.remember(tx, await this.checkout.intent(intentId, row.stripeAccountId));
            if (onOrder) {
                // Recorded while still completing at the bank: settled once Stripe says it succeeded.
                if (intent.status === 'succeeded') {
                    await this.orderService.settlePayment(tx, onOrder.id);
                    await this.markRecorded(tx, intent);
                }
                return { placed: true, orderCode: order.code, message: null };
            }
            if (!HELD.has(intent.status)) {
                return { placed: false, orderCode: order.code, message: intent.last_payment_error?.message ?? 'The card was not charged' };
            }
            if (!order.active) {
                const placed = order.state !== 'Cancelled';
                await this.release(tx, order, row, intent, placed ? 'the order was already paid' : 'the order was cancelled');
                return { placed, orderCode: order.code, message: placed ? null : 'This order was cancelled' };
            }
            if (order.state === 'AddingItems') {
                const moved = await this.orderService.transitionToState(tx, order.id, 'ArrangingPayment');
                if (isGraphQlErrorResult(moved)) {
                    await this.release(tx, order, row, intent, moved.message);
                    return { placed: false, orderCode: order.code, message: moved.message };
                }
            }
            const added = await this.orderService.addPaymentToOrder(tx, order.id, { method: await this.checkout.cardMethodCode(tx), metadata: { paymentIntentId: intentId } });
            // addPaymentToOrder's order doesn't carry its payments; read them back to see how this one went.
            const payments = isGraphQlErrorResult(added) ? [] : ((await this.orderService.findOne(tx, order.id, ['payments']))?.payments ?? []);
            const payment = payments.find(candidate => candidate.transactionId === intentId && candidate.state !== 'Declined' && candidate.state !== 'Error') ?? payments.filter(candidate => candidate.transactionId === intentId).pop();
            if (isGraphQlErrorResult(added) || !payment || (payment.state !== 'Authorized' && payment.state !== 'Settled')) {
                const reason = isGraphQlErrorResult(added) ? added.message : (payment?.errorMessage ?? 'the payment was refused');
                await this.release(tx, order, row, await this.checkout.intent(intentId, row.stripeAccountId), reason);
                return { placed: false, orderCode: order.code, message: isGraphQlErrorResult(added) ? added.message : reason };
            }
            // The handler captured it, so Stripe's status is newer than `intent`: recorded once settled, or still completing.
            await this.setStatus(tx, intentId, payment.state === 'Settled' ? 'recorded' : 'processing');
            return { placed: true, orderCode: order.code, message: null };
        });
    }

    /**
     * Opens the active order for changes again. A payment the shopper already authorised is recorded first (the order
     * is then placed and returned as it is); unfinished payments are cancelled, so an old tab can't complete one.
     */
    async reopen(ctx: RequestContext): Promise<Order> {
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        if (!active) {
            throw new UserInputError('There is nothing in the cart');
        }
        return this.connection.withTransaction(ctx, async tx => {
            const order = await this.locked(tx, active.id);
            if (order.state !== 'ArrangingPayment') {
                return order;
            }
            const settled = await this.settleOpenPayments(tx, order);
            if (settled) {
                return (await this.orderService.findOne(tx, order.id)) as Order;
            }
            const reopened = await this.orderService.transitionToState(tx, order.id, 'AddingItems');
            if (isGraphQlErrorResult(reopened)) {
                throw new UserInputError(reopened.message);
            }
            return reopened;
        });
    }

    /**
     * Whether an order waiting for payment may go back to adding items (the order process asks): not while a payment the
     * shopper authorised is unrecorded or still completing. `reopen` records or cancels those first.
     */
    async mayReopen(ctx: RequestContext, order: Order): Promise<true | string> {
        const rows = await this.connection.getRepository(ctx, CardPaymentIntent).find({ where: { orderId: Number(order.id), status: Not(In([...FINAL_INTENT_STATUSES])) } });
        for (const row of rows) {
            const intent = await this.checkout.intent(row.intentId, row.stripeAccountId);
            if (HELD.has(intent.status)) {
                return 'A card payment for this order is going through. Wait a moment, then refresh.';
            }
        }
        return true;
    }

    /** Stripe says a payment failed or was cancelled: a recorded, still-completing payment is declined and its order cancelled. */
    async failed(ctx: RequestContext, intent: Stripe.PaymentIntent): Promise<void> {
        const row = await this.connection.getRepository(ctx, CardPaymentIntent).findOne({ where: { intentId: intent.id, channelId: Number(ctx.channelId) } });
        if (!row) {
            return;
        }
        await this.connection.withTransaction(ctx, async tx => {
            await this.remember(tx, intent);
            const locked = await this.locked(tx, row.orderId);
            const order = (await this.orderService.findOne(tx, locked.id, ['payments'])) as Order;
            const pending = order.payments.find(payment => payment.transactionId === intent.id && payment.state === 'Authorized');
            if (!pending) {
                return;
            }
            const declined = await this.orderService.transitionPaymentToState(tx, pending.id, 'Declined');
            if (isGraphQlErrorResult(declined)) {
                Logger.error(`Card payment ${intent.id} failed but could not be declined on order ${order.code}: ${declined.message}`, 'Payments');
            }
            const reason = intent.last_payment_error?.message ?? (intent.status === 'canceled' ? 'The card payment was cancelled' : 'The card payment failed');
            const cancelled = await this.orderService.cancelOrder(tx, { orderId: order.id, reason, cancelShipping: true });
            if (isGraphQlErrorResult(cancelled)) {
                Logger.error(`Order ${order.code} could not be cancelled after its card payment failed: ${cancelled.message}`, 'Payments');
            }
            await this.note(tx, order.id, `Stripe reported that the card payment of ${money(intent.amount, intent.currency)} (${intent.id}) failed: ${reason}. The order was cancelled.`);
        });
    }

    /** The order a recorded card payment belongs to, in this store. */
    async orderOf(ctx: RequestContext, intentId: string | undefined): Promise<ID | null> {
        if (!intentId) {
            return null;
        }
        const row = await this.connection.getRepository(ctx, CardPaymentIntent).findOne({ where: { intentId, channelId: Number(ctx.channelId) } });
        return row?.orderId ?? null;
    }

    /** The order a card payment belongs to: from the record of payments, or, for one made before it, from its metadata. */
    async orderFor(ctx: RequestContext, intent: Stripe.PaymentIntent, stripeAccountId: string): Promise<ID | null> {
        const row = await this.connection.getRepository(ctx, CardPaymentIntent).findOne({ where: { intentId: intent.id, channelId: Number(ctx.channelId) } });
        if (row) {
            return row.orderId;
        }
        const code = intent.metadata?.order_code;
        if (!code || intent.metadata?.channel_id !== String(ctx.channelId)) {
            return null;
        }
        const order = await this.connection
            .getRepository(ctx, Order)
            .createQueryBuilder('order')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('order.code = :code', { code })
            .getOne();
        if (!order) {
            return null;
        }
        await this.connection
            .getRepository(ctx, CardPaymentIntent)
            .insert(
                new CardPaymentIntent({
                    intentId: intent.id,
                    orderId: Number(order.id),
                    orderCode: order.code,
                    channelId: Number(ctx.channelId),
                    stripeAccountId,
                    amount: intent.amount,
                    currency: intent.currency,
                    status: intent.status,
                }),
            )
            .catch(() => undefined);
        return order.id;
    }

    /**
     * Settles every card payment no webhook has: authorised ones are recorded (or released), charged ones that can't be
     * placed are refunded after an hour, abandoned ones are cancelled after a day, and refunds Stripe couldn't be reached
     * for are sent again with their keys. It runs every few minutes, so payments are right even when webhooks are late,
     * misconfigured or (locally) not forwarded.
     */
    async reconcile(): Promise<{ checked: number; placed: number; released: number; refundsResent: number }> {
        const summary = { checked: 0, placed: 0, released: 0, refundsResent: 0 };
        if (!this.stripe.configured()) {
            return summary;
        }
        const rows = await this.connection.rawConnection.getRepository(CardPaymentIntent).find({
            where: { status: Not(In([...FINAL_INTENT_STATUSES])), createdAt: MoreThan(new Date(Date.now() - RECONCILE_WINDOW_MS)) },
            order: { createdAt: 'ASC' },
        });
        for (const row of rows) {
            summary.checked++;
            try {
                const ctx = await this.contextFor(row.channelId);
                if (!ctx) continue;
                const intent = await this.stripe.api().paymentIntents.retrieve(row.intentId, {}, { stripeAccount: row.stripeAccountId });
                await this.remember(ctx, intent);
                if (HELD.has(intent.status)) {
                    const outcome = await this.complete(ctx, row.orderId, intent.id);
                    if (outcome.placed) {
                        summary.placed++;
                    } else if (intent.status === 'succeeded' && Date.now() - row.createdAt.getTime() > GIVE_UP_AFTER_MS) {
                        await this.connection.withTransaction(ctx, async tx => {
                            const order = (await this.orderService.findOne(tx, row.orderId)) as Order;
                            await this.release(tx, order, row, intent, outcome.message ?? 'the order could not be placed');
                        });
                        summary.released++;
                    }
                } else if (OPEN.has(intent.status) && Date.now() - row.updatedAt.getTime() > ABANDONED_AFTER_MS) {
                    await this.remember(ctx, await this.stripe.api().paymentIntents.cancel(intent.id, {}, { stripeAccount: row.stripeAccountId }));
                    summary.released++;
                }
            } catch (error) {
                Logger.error(`Reconciling card payment ${row.intentId} failed: ${String(error)}`, 'Payments');
            }
        }
        summary.refundsResent = await this.resendRefunds();
        return summary;
    }

    private async resendRefunds(): Promise<number> {
        const refunds = await this.connection.rawConnection
            .getRepository(Refund)
            .find({ where: { state: 'Pending', transactionId: IsNull(), createdAt: LessThan(new Date(Date.now() - 60_000)) }, relations: { payment: { order: { channels: true } } } });
        let resent = 0;
        for (const refund of refunds) {
            if (!(refund.metadata as { unsent?: boolean } | undefined)?.unsent) continue;
            const channel = refund.payment.order.channels.find(candidate => candidate.code !== DEFAULT_CHANNEL_CODE);
            const ctx = channel ? await this.contextFor(Number(channel.id)) : null;
            const account = ctx ? await this.payments.accountFor(ctx, ctx.channelId) : null;
            if (!ctx || !account || !refund.payment.transactionId) continue;
            try {
                const sent = await this.checkout.resendRefund(account.stripeAccountId, refund, refund.payment.order.code, refund.payment.transactionId);
                refund.transactionId = sent.id;
                refund.metadata = { ...(refund.metadata ?? {}), unsent: false, stripeRefundId: sent.id };
                await this.connection.rawConnection.getRepository(Refund).save(refund, { reload: false });
                const state = refundState(sent);
                if (state !== 'Pending') {
                    await this.connection.withTransaction(ctx, tx => this.orderService.transitionRefundToState(tx, refund.id, state, sent.id));
                }
                resent++;
            } catch (error) {
                Logger.error(`Sending refund ${String(refund.id)} again failed: ${String(error)}`, 'Payments');
            }
        }
        return resent;
    }

    /** Records or cancels the order's unfinished payments; true when one placed the order. */
    private async settleOpenPayments(ctx: RequestContext, order: Order): Promise<boolean> {
        const rows = await this.connection.getRepository(ctx, CardPaymentIntent).find({ where: { orderId: Number(order.id), status: Not(In([...FINAL_INTENT_STATUSES])) } });
        for (const row of rows) {
            const intent = await this.remember(ctx, await this.checkout.intent(row.intentId, row.stripeAccountId));
            if (HELD.has(intent.status)) {
                if ((await this.complete(ctx, order.id, intent.id)).placed) {
                    return true;
                }
            } else if (OPEN.has(intent.status)) {
                await this.remember(ctx, await this.stripe.api().paymentIntents.cancel(intent.id, {}, { stripeAccount: row.stripeAccountId }));
            }
        }
        return false;
    }

    /** Gives a payment that can't be placed back: its hold cancelled, or a refund if it was charged; noted on the order. */
    private async release(ctx: RequestContext, order: Order, row: CardPaymentIntent, intent: Stripe.PaymentIntent, reason: string): Promise<void> {
        const options = { stripeAccount: row.stripeAccountId };
        let outcome: string;
        try {
            if (intent.status === 'succeeded') {
                await this.stripe
                    .api()
                    .refunds.create({ payment_intent: intent.id, refund_application_fee: true, metadata: { order_code: order.code } }, { ...options, idempotencyKey: `release:${intent.id}` });
                await this.setStatus(ctx, intent.id, 'refunded');
                outcome = 'was refunded in full';
            } else if (intent.status === 'processing') {
                outcome = 'is still completing at the bank; it will be refunded once it does';
            } else {
                await this.remember(ctx, await this.stripe.api().paymentIntents.cancel(intent.id, {}, options));
                outcome = 'was cancelled, so nothing was taken';
            }
        } catch (error) {
            Logger.error(`Releasing card payment ${intent.id} for order ${order.code} failed (the reconciliation tries again): ${String(error)}`, 'Payments');
            outcome = 'could not be released yet; it will be retried';
        }
        Logger.warn(`Card payment ${intent.id} for order ${order.code} ${outcome}: ${reason}`, 'Payments');
        await this.note(ctx, order.id, `A card payment of ${money(intent.amount, intent.currency)} (${intent.id}) ${outcome}, because ${reason}.`);
    }

    private async remember(ctx: RequestContext, intent: Stripe.PaymentIntent): Promise<Stripe.PaymentIntent> {
        await this.connection
            .getRepository(ctx, CardPaymentIntent)
            .update({ intentId: intent.id, status: Not(In(['recorded', 'refunded'])) }, { status: intent.status, amount: intent.amount });
        return intent;
    }

    private async markRecorded(ctx: RequestContext, intent: Stripe.PaymentIntent): Promise<void> {
        if (intent.status === 'succeeded') {
            await this.setStatus(ctx, intent.id, 'recorded');
        }
    }

    private async setStatus(ctx: RequestContext, intentId: string, status: string): Promise<void> {
        await this.connection.getRepository(ctx, CardPaymentIntent).update({ intentId }, { status });
    }

    private async locked(ctx: RequestContext, orderId: ID): Promise<Order> {
        const order = await this.connection.getRepository(ctx, Order).createQueryBuilder('locked').setLock('pessimistic_write').where('locked.id = :id', { id: orderId }).getOne();
        if (!order) {
            throw new UserInputError('The order could not be found');
        }
        return order;
    }

    private async note(ctx: RequestContext, orderId: ID, note: string): Promise<void> {
        await this.historyService.createHistoryEntryForOrder({ ctx, orderId, type: HistoryEntryType.ORDER_NOTE, data: { note } }, false);
    }

    private async contextFor(channelId: number): Promise<RequestContext | null> {
        const channel = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: channelId }, select: { id: true, token: true } });
        if (!channel) {
            return null;
        }
        return this.requestContextService.create({ apiType: 'admin', channelOrToken: await this.channelService.getChannelFromToken(channel.token) });
    }
}

