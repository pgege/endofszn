import { Injectable } from '@nestjs/common';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import {
    ActiveOrderService,
    EventBus,
    HistoryService,
    ID,
    isGraphQlErrorResult,
    Logger,
    Order,
    OrderService,
    Refund,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import type Stripe from 'stripe';
import { In, Not } from 'typeorm';
import { clientAddress } from '../../../client-address';
import { logEvent } from '../../../logging';
import { CardPaymentIntent, FINAL_INTENT_STATUSES } from '../entities/card-payment-intent.entity';
import { CardAttemptsService } from './card-attempts.service';
import { feeAmount, PlatformFeeService } from './platform-fee.service';
import { paymentMethodTypesOf, StorePaymentsService } from './store-payments.service';
import { CardPaymentAttentionEvent } from '../payments.events';
import { refundState, StripeCheckoutService } from './stripe-checkout.service';
import { StripeService, stripeMessage } from './stripe.service';

/** Statuses where the shopper has authorised (or Stripe is completing) the payment: it's recorded, or its hold cancelled. */
const HELD = new Set(['requires_capture', 'processing', 'succeeded']);
/** Statuses where the payment is still waiting for the shopper; it can be updated, or cancelled so it can't complete. */
const OPEN = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);
/** What the shopper sees for a charged payment the store's team has been asked to sort out. */
const WITH_THE_STORE = 'The store has been told about this payment and will contact you about your order.';

const money = (amount: number, currency: string) => `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;

export interface StripePaymentIntentView {
    paymentIntentId: string;
    clientSecret: string;
    stripeAccountId: string;
    publishableKey: string;
    paymentMethodCode: string;
}

/**
 * What checkout does next: pay with this card payment, show the order (already paid by an earlier one), or, after
 * repeated declined cards, show the human check and pay again with its token.
 */
export interface CardPaymentStart {
    intent: StripePaymentIntentView | null;
    paidOrderCode: string | null;
    humanCheck: { provider: string; siteKey: string } | null;
}

/** What on an order needs a person: refunds Stripe couldn't be reached for, and charged payments that aren't on it. */
export interface CardPaymentProblems {
    unsentRefunds: Array<{ id: ID; total: number; createdAt: Date; error: string | null }>;
    chargedPayments: Array<{ paymentIntentId: string; amount: number; currency: string; createdAt: Date }>;
}

export interface CardPaymentOutcome {
    placed: boolean;
    orderCode: string;
    message: string | null;
}

/**
 * Card payments for orders, from the payment to the placed order. One path records a payment on its order
 * (`complete`), under a lock on the order, and the browser, Stripe's webhooks and checkout all use it, so a payment is
 * recorded once whoever arrives first. Stripe sends its webhooks again until commerce accepts them (for up to three
 * days), so no timer is needed to catch a payment the browser didn't report.
 *
 * Payments are only authorised in the browser and charged when they're recorded (the `stripe-card` handler), so a
 * payment that can't be recorded is usually just a hold, which is cancelled: nothing was taken. Money is never sent
 * back without a person: a payment that was charged and still can't be placed is noted on the order and the store's
 * owners are alerted, to fulfil the order or refund it from the order page. Every payment made for an order is kept
 * (`CardPaymentIntent`), so none is lost when a cart changes or a tab is left open.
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
        private eventBus: EventBus,
        private attempts: CardAttemptsService,
    ) {}

    /**
     * A card payment for the active order, which must be waiting for payment at the total the shopper saw. A payment
     * the shopper already authorised for this order is recorded instead (the order is then placed), never offered again.
     * After repeated declined cards a payment needs `humanCheckToken` (`CardAttemptsService`).
     */
    async start(ctx: RequestContext, expectedTotal: number, humanCheckToken?: string | null): Promise<CardPaymentStart | null> {
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        if (!active) {
            throw new UserInputError('There is nothing in the cart to pay for');
        }
        const address = clientAddress(ctx.req);
        const gate = await this.attempts.gate(Number(active.id), address, humanCheckToken);
        if (!gate.open) {
            if (!gate.humanCheck) {
                throw new UserInputError('Too many cards were declined. Please wait an hour, then try again.');
            }
            return { intent: null, paidOrderCode: null, humanCheck: gate.humanCheck };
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
                            return { intent: null, paidOrderCode: order.code, humanCheck: null };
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
                await this.attempts.madeFrom(intent.id, address);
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
                    humanCheck: null,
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
     * recorded (the order changed, or was already paid) has its hold cancelled; one that was already charged is handed
     * to the store's team (`cannotPlace`), never refunded here.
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
            if (row.status === 'needs_attention') {
                // Already handed to the store's team: a repeated report changes nothing and alerts nobody again.
                const placed = !order.active && order.state !== 'Cancelled';
                return { placed, orderCode: order.code, message: placed ? null : WITH_THE_STORE };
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
                const charged = await this.cannotPlace(tx, order, row, intent, placed ? 'the order was already paid by another payment' : 'the order was cancelled');
                return { placed, orderCode: order.code, message: placed ? null : charged ? WITH_THE_STORE : 'This order was cancelled' };
            }
            if (order.state === 'AddingItems') {
                const moved = await this.orderService.transitionToState(tx, order.id, 'ArrangingPayment');
                if (isGraphQlErrorResult(moved)) {
                    const charged = await this.cannotPlace(tx, order, row, intent, moved.message);
                    return { placed: false, orderCode: order.code, message: charged ? WITH_THE_STORE : moved.message };
                }
            }
            const added = await this.orderService.addPaymentToOrder(tx, order.id, { method: await this.checkout.cardMethodCode(tx), metadata: { paymentIntentId: intentId } });
            // addPaymentToOrder's order doesn't carry its payments; read them back to see how this one went.
            const payments = isGraphQlErrorResult(added) ? [] : ((await this.orderService.findOne(tx, order.id, ['payments']))?.payments ?? []);
            const payment = payments.find(candidate => candidate.transactionId === intentId && candidate.state !== 'Declined' && candidate.state !== 'Error') ?? payments.filter(candidate => candidate.transactionId === intentId).pop();
            if (isGraphQlErrorResult(added) || !payment || (payment.state !== 'Authorized' && payment.state !== 'Settled')) {
                const reason = isGraphQlErrorResult(added) ? added.message : (payment?.errorMessage ?? 'the payment was refused');
                const charged = await this.cannotPlace(tx, order, row, await this.checkout.intent(intentId, row.stripeAccountId), reason);
                return { placed: false, orderCode: order.code, message: charged ? WITH_THE_STORE : reason };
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

    /**
     * Stripe says a card was declined on a payment: counted against card testing, and the payment cancelled after its
     * last try, so its client secret can't be tried with more cards. Nothing was held, so cancelling takes nothing.
     */
    async declined(ctx: RequestContext, intent: Stripe.PaymentIntent): Promise<void> {
        const row = await this.connection.getRepository(ctx, CardPaymentIntent).findOne({ where: { intentId: intent.id, channelId: Number(ctx.channelId) } });
        if (!row || intent.status !== 'requires_payment_method') {
            return;
        }
        if (await this.attempts.declined(intent.id, row.orderId)) {
            try {
                await this.remember(ctx, await this.stripe.api().paymentIntents.cancel(intent.id, {}, { stripeAccount: row.stripeAccountId }));
            } catch (error) {
                Logger.warn(`Card payment ${intent.id} reached its declined-card limit but couldn't be cancelled: ${stripeMessage(error)}`, 'Payments');
            }
        }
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
        // Stripe's webhook and the browser can both arrive first: the one that loses finds the row already there.
        await this.connection
            .getRepository(ctx, CardPaymentIntent)
            .createQueryBuilder()
            .insert()
            .values(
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
            .orIgnore()
            .execute();
        return order.id;
    }

    /** What on the order needs a person (the order page's Card payment problems). */
    async problems(ctx: RequestContext, orderId: ID): Promise<CardPaymentProblems> {
        const order = await this.orderInStore(ctx, orderId);
        const refunds = await this.connection
            .getRepository(ctx, Refund)
            .find({ where: { payment: { order: { id: order.id } }, state: 'Pending' }, order: { createdAt: 'ASC' } });
        const charged = await this.connection
            .getRepository(ctx, CardPaymentIntent)
            .find({ where: { orderId: Number(order.id), status: 'needs_attention' }, order: { createdAt: 'ASC' } });
        return {
            unsentRefunds: refunds
                .filter(refund => (refund.metadata as { unsent?: boolean } | undefined)?.unsent)
                .map(refund => ({ id: refund.id, total: refund.total, createdAt: refund.createdAt, error: (refund.metadata as { error?: string }).error ?? null })),
            chargedPayments: charged.map(row => ({ paymentIntentId: row.intentId, amount: row.amount, currency: row.currency, createdAt: row.createdAt })),
        };
    }

    /** Sends a refund Stripe couldn't be reached for again, when a person asks; never twice (`StripeCheckoutService.sendAgain`). */
    async sendRefundAgain(ctx: RequestContext, refundId: ID): Promise<Refund> {
        return this.connection.withTransaction(ctx, async tx => {
            const refund = await this.connection
                .getRepository(tx, Refund)
                .createQueryBuilder('refund')
                .setLock('pessimistic_write', undefined, ['refund'])
                .innerJoinAndSelect('refund.payment', 'payment')
                .innerJoinAndSelect('payment.order', 'order')
                .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId: tx.channelId })
                .where('refund.id = :id', { id: refundId })
                .getOne();
            if (!refund || refund.state !== 'Pending' || !(refund.metadata as { unsent?: boolean } | undefined)?.unsent || !refund.payment.transactionId) {
                throw new UserInputError('That refund was already sent to Stripe');
            }
            const account = await this.payments.accountFor(tx, tx.channelId);
            if (!account) {
                throw new UserInputError("This store's Stripe account could not be found");
            }
            let sent: Stripe.Refund;
            try {
                sent = await this.checkout.sendAgain(account.stripeAccountId, refund, refund.payment.order.code, refund.payment.transactionId);
            } catch (error) {
                throw new UserInputError(`Stripe couldn't be reached, so the refund still isn't sent: ${stripeMessage(error)}. Try again in a moment.`);
            }
            refund.metadata = { ...(refund.metadata ?? {}), unsent: false, stripeRefundId: sent.id };
            refund.transactionId = sent.id;
            await this.connection.getRepository(tx, Refund).save(refund, { reload: false });
            const state = refundState(sent);
            if (state !== 'Pending') {
                const moved = await this.orderService.transitionRefundToState(tx, refund.id, state, sent.id);
                if (isGraphQlErrorResult(moved)) {
                    throw new UserInputError(moved.message);
                }
            }
            return (await this.connection.getRepository(tx, Refund).findOne({ where: { id: refund.id } })) as Refund;
        });
    }

    /**
     * Refunds a charged card payment that couldn't be placed on the order, in full, when a person decides to. Once only:
     * the order is locked and the payment must still be waiting for a decision.
     */
    async refundUnplaced(ctx: RequestContext, orderId: ID, intentId: string): Promise<CardPaymentProblems> {
        await this.connection.withTransaction(ctx, async tx => {
            const order = await this.orderInStore(tx, orderId);
            await this.locked(tx, order.id);
            const row = await this.connection.getRepository(tx, CardPaymentIntent).findOne({ where: { intentId, orderId: Number(order.id), status: 'needs_attention' } });
            if (!row) {
                throw new UserInputError('That payment is not waiting for a decision');
            }
            let refund: Stripe.Refund;
            try {
                refund = await this.checkout.refundUnplaced(row.stripeAccountId, intentId, order.code);
            } catch (error) {
                throw new UserInputError(`Stripe couldn't refund the payment: ${stripeMessage(error)}. Try again in a moment.`);
            }
            await this.setStatus(tx, intentId, 'refunded');
            await this.note(tx, order.id, `The card payment of ${money(row.amount, row.currency)} (${intentId}) that wasn't on this order was refunded in full (${refund.id}).`);
        });
        return this.problems(ctx, orderId);
    }

    private async orderInStore(ctx: RequestContext, orderId: ID): Promise<Order> {
        const order = await this.connection
            .getRepository(ctx, Order)
            .createQueryBuilder('order')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('order.id = :id', { id: orderId })
            .getOne();
        if (!order) {
            throw new UserInputError('The order could not be found');
        }
        return order;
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

    /**
     * A card payment that can't be placed on its order. A hold is cancelled, so nothing is taken. A payment that was
     * already charged is never refunded here: it's marked as needing attention, noted on the order, and the store's
     * owners are alerted to fulfil the order or refund it from the order page. One still completing at the bank is left
     * alone; Stripe reports it again when it succeeds or fails. True when the payment was charged.
     */
    private async cannotPlace(ctx: RequestContext, order: Order, row: CardPaymentIntent, intent: Stripe.PaymentIntent, reason: string): Promise<boolean> {
        const amount = money(intent.amount, intent.currency);
        if (intent.status === 'succeeded') {
            await this.setStatus(ctx, intent.id, 'needs_attention');
            logEvent('card.payment.needs_attention', `Card payment ${intent.id} of ${amount} was charged but can't be placed on order ${order.code} (${reason}); the store's owners were alerted`, {
                store: ctx.channel.code,
                order: order.code,
                paymentIntent: intent.id,
            });
            await this.note(
                ctx,
                order.id,
                `A card payment of ${amount} (${intent.id}) was charged but couldn't be added to this order, because ${reason}. Nothing was refunded. Fulfil the order or refund the payment from Card payment problems on this page.`,
            );
            await this.eventBus.publish(new CardPaymentAttentionEvent(ctx, order, intent.id, intent.amount, intent.currency, reason));
            return true;
        }
        if (intent.status === 'processing') {
            Logger.warn(`Card payment ${intent.id} for order ${order.code} is still completing at the bank and can't be placed (${reason}); Stripe reports it again when it finishes`, 'Payments');
            return false;
        }
        let outcome: string;
        try {
            await this.remember(ctx, await this.stripe.api().paymentIntents.cancel(intent.id, {}, { stripeAccount: row.stripeAccountId }));
            outcome = 'was cancelled, so nothing was taken';
        } catch (error) {
            Logger.error(`Cancelling the hold of card payment ${intent.id} for order ${order.code} failed: ${String(error)}`, 'Payments');
            outcome = "couldn't be cancelled; nothing was taken, and the shopper's bank releases the hold within 7 days";
        }
        Logger.warn(`The hold of card payment ${intent.id} for order ${order.code} ${outcome}: ${reason}`, 'Payments');
        await this.note(ctx, order.id, `A card payment hold of ${amount} (${intent.id}) ${outcome}, because ${reason}.`);
        return false;
    }

    private async remember(ctx: RequestContext, intent: Stripe.PaymentIntent): Promise<Stripe.PaymentIntent> {
        await this.connection
            .getRepository(ctx, CardPaymentIntent)
            .update({ intentId: intent.id, status: Not(In(['recorded', 'refunded', 'needs_attention'])) }, { status: intent.status, amount: intent.amount });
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
}
