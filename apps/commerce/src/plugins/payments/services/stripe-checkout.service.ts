import { Injectable } from '@nestjs/common';
import {
    CancelPaymentErrorResult,
    CancelPaymentResult,
    CreatePaymentErrorResult,
    CreatePaymentResult,
    CreateRefundResult,
    Order,
    Payment,
    PaymentMetadata,
    PaymentMethod,
    Refund,
    RequestContext,
    SettlePaymentErrorResult,
    SettlePaymentResult,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import type Stripe from 'stripe';
import { In } from 'typeorm';
import { CardPaymentIntent } from '../entities/card-payment-intent.entity';
import { STRIPE_CARD_HANDLER } from '../payment-codes';
import { StorePaymentsService } from './store-payments.service';
import { isRetryable, StripeService, stripeMessage } from './stripe.service';

/**
 * Vendure's side of a card payment (the `stripe-card` handler): it records a payment the shopper has authorised, and
 * charges it then. Payments are authorised in the browser (manual capture) and captured here, once Vendure has accepted
 * the payment for the order, so money is only ever taken for an order that is being placed. Placing orders from
 * payments, and everything around it, is `CardPaymentService`.
 */
@Injectable()
export class StripeCheckoutService {
    private trusted = new Map<string, Stripe.PaymentIntent>();

    constructor(
        private stripe: StripeService,
        private payments: StorePaymentsService,
        private connection: TransactionalConnection,
    ) {}

    async createPayment(ctx: RequestContext, order: Order, amount: number, metadata: PaymentMetadata): Promise<CreatePaymentResult | CreatePaymentErrorResult> {
        const intentId = typeof metadata?.paymentIntentId === 'string' ? metadata.paymentIntentId : '';
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!intentId || !account) {
            return { amount, state: 'Declined', errorMessage: 'The card payment could not be found' };
        }
        const known = await this.connection.getRepository(ctx, CardPaymentIntent).findOne({ where: { intentId, orderId: Number(order.id) } });
        if (!known) {
            return { amount, state: 'Declined', errorMessage: 'That card payment belongs to a different order' };
        }
        if (await this.alreadyOnOrder(ctx, order, intentId)) {
            return { amount, state: 'Declined', errorMessage: 'This card payment is already on the order' };
        }
        let intent: Stripe.PaymentIntent;
        try {
            intent = this.trusted.get(intentId) ?? (await this.retrieve(intentId, account.stripeAccountId));
        } catch (error) {
            return { amount, state: 'Error', errorMessage: stripeMessage(error) };
        }
        if (intent.metadata?.order_code !== order.code || intent.amount !== amount || intent.currency !== order.currencyCode.toLowerCase()) {
            return { amount, state: 'Declined', transactionId: intent.id, errorMessage: 'The card payment does not match the order' };
        }
        if (intent.status === 'requires_capture') {
            try {
                intent = await this.stripe.api().paymentIntents.capture(intent.id, {}, { stripeAccount: account.stripeAccountId, idempotencyKey: `capture:${intent.id}` });
            } catch (error) {
                return { amount, state: 'Error', transactionId: intent.id, errorMessage: stripeMessage(error) };
            }
        }
        const recorded = { stripeAccountId: account.stripeAccountId, public: { status: intent.status } };
        if (intent.status === 'succeeded') {
            return { amount, state: 'Settled', transactionId: intent.id, metadata: recorded };
        }
        if (intent.status === 'processing') {
            return { amount, state: 'Authorized', transactionId: intent.id, metadata: recorded };
        }
        return {
            amount,
            state: 'Declined',
            transactionId: intent.id,
            errorMessage: intent.last_payment_error?.message ?? 'The card was not charged',
            metadata: recorded,
        };
    }

    async settlePayment(ctx: RequestContext, payment: Payment): Promise<SettlePaymentResult | SettlePaymentErrorResult> {
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!account || !payment.transactionId) {
            return { success: false, errorMessage: 'The card payment could not be found' };
        }
        try {
            const intent = this.trusted.get(payment.transactionId) ?? (await this.retrieve(payment.transactionId, account.stripeAccountId));
            return intent.status === 'succeeded' ? { success: true } : { success: false, errorMessage: 'The card payment has not completed yet' };
        } catch (error) {
            return { success: false, errorMessage: stripeMessage(error) };
        }
    }

    async cancelPayment(ctx: RequestContext, payment: Payment): Promise<CancelPaymentResult | CancelPaymentErrorResult> {
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!account || !payment.transactionId) {
            return { success: false, errorMessage: 'The card payment could not be found' };
        }
        try {
            const intent = await this.retrieve(payment.transactionId, account.stripeAccountId);
            if (intent.status !== 'canceled') {
                await this.stripe.api().paymentIntents.cancel(payment.transactionId, {}, { stripeAccount: account.stripeAccountId });
            }
            return { success: true };
        } catch (error) {
            return { success: false, errorMessage: stripeMessage(error) };
        }
    }

    /**
     * A refund, at most once per request: the payment row is locked so two requests at once can't share a key, and the
     * key counts the payment's earlier refunds, so a second refund of the same amount is a new refund. The key goes on
     * the refund in Stripe too. When Stripe can't be reached (after the client's own retries with the same key), Stripe
     * is asked whether the refund arrived; if it can't say, the refund stays Pending and marked unsent. Stripe's refund
     * event settles it if it did arrive (matched by the key), and otherwise the merchant sends it again from the order
     * (`sendAgain`), which looks for it in Stripe first, so a refund is never made twice, however late.
     */
    async createRefund(ctx: RequestContext, amount: number, order: Order, payment: Payment): Promise<CreateRefundResult> {
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!account || !payment.transactionId) {
            return { state: 'Failed', metadata: { error: 'The card payment could not be found' } };
        }
        await this.connection.getRepository(ctx, Payment).createQueryBuilder('locked').setLock('pessimistic_write').where('locked.id = :id', { id: payment.id }).getOne();
        const earlier = await this.connection.getRepository(ctx, Refund).count({ where: { paymentId: payment.id } });
        const refundKey = `refund:${String(payment.id)}:${earlier}:${amount}`;
        try {
            const refund = await this.sendRefund(account.stripeAccountId, payment.transactionId, amount, order.code, refundKey);
            return { state: refundState(refund), transactionId: refund.id, metadata: { stripeRefundId: refund.id, refundKey } };
        } catch (error) {
            if (!isRetryable(error)) {
                return { state: 'Failed', metadata: { error: stripeMessage(error) } };
            }
            const arrived = await this.findRefund(account.stripeAccountId, payment.transactionId, refundKey).catch(() => undefined);
            if (arrived) {
                return { state: refundState(arrived), transactionId: arrived.id, metadata: { stripeRefundId: arrived.id, refundKey } };
            }
            return { state: 'Pending', metadata: { refundKey, unsent: true, error: stripeMessage(error) } };
        }
    }

    /**
     * Sends a refund Stripe couldn't be reached for, when the merchant asks: the refund Stripe already has under its key
     * if it arrived after all, or the same request again. Looking first means a retry days later (when Stripe has
     * forgotten the key) can't refund twice.
     */
    async sendAgain(stripeAccountId: string, refund: Refund, orderCode: string, intentId: string): Promise<Stripe.Refund> {
        const key = (refund.metadata as { refundKey?: string } | undefined)?.refundKey;
        if (!key) {
            throw new UserInputError('This refund has no key to send it again with');
        }
        return (await this.findRefund(stripeAccountId, intentId, key)) ?? this.sendRefund(stripeAccountId, intentId, refund.total, orderCode, key);
    }

    /** A full refund of a charged card payment that isn't on any order, when a person decides to refund it. */
    async refundUnplaced(stripeAccountId: string, intentId: string, orderCode: string): Promise<Stripe.Refund> {
        const key = `unplaced:${intentId}`;
        return (
            (await this.findRefund(stripeAccountId, intentId, key)) ??
            this.stripe
                .api()
                .refunds.create(
                    { payment_intent: intentId, refund_application_fee: true, metadata: { order_code: orderCode, refund_key: key } },
                    { stripeAccount: stripeAccountId, idempotencyKey: key },
                )
        );
    }

    private async findRefund(stripeAccountId: string, intentId: string, key: string): Promise<Stripe.Refund | undefined> {
        for await (const refund of this.stripe.api().refunds.list({ payment_intent: intentId, limit: 100 }, { stripeAccount: stripeAccountId })) {
            if (refund.metadata?.refund_key === key) {
                return refund;
            }
        }
        return undefined;
    }

    private sendRefund(stripeAccountId: string, intentId: string, amount: number, orderCode: string, key: string): Promise<Stripe.Refund> {
        return this.stripe
            .api()
            .refunds.create(
                { payment_intent: intentId, amount, refund_application_fee: true, metadata: { order_code: orderCode, refund_key: key } },
                { stripeAccount: stripeAccountId, idempotencyKey: key },
            );
    }

    async withTrustedIntent<T>(intent: Stripe.PaymentIntent, work: () => Promise<T>): Promise<T> {
        this.trusted.set(intent.id, intent);
        try {
            return await work();
        } finally {
            this.trusted.delete(intent.id);
        }
    }

    /** A card payment as Stripe has it now; the copy from a signed webhook event while that event is handled. */
    async intent(intentId: string, stripeAccountId: string): Promise<Stripe.PaymentIntent> {
        return this.trusted.get(intentId) ?? this.retrieve(intentId, stripeAccountId);
    }

    async cardMethodCode(ctx: RequestContext): Promise<string> {
        const methods = await this.connection.getRepository(ctx, PaymentMethod).find({ where: { channels: { id: ctx.channelId }, enabled: true } });
        const method = methods.find(candidate => candidate.handler.code === STRIPE_CARD_HANDLER);
        if (!method) {
            throw new UserInputError("This store can't take card payments yet");
        }
        return method.code;
    }

    async alreadyOnOrder(ctx: RequestContext, order: Order, intentId: string): Promise<boolean> {
        await this.connection.getRepository(ctx, Order).createQueryBuilder('locked').setLock('pessimistic_write').where('locked.id = :id', { id: order.id }).getOne();
        const paid = await this.connection.getRepository(ctx, Payment).count({ where: { order: { id: order.id }, transactionId: intentId, state: In(['Authorized', 'Settled']) } });
        return paid > 0;
    }

    private retrieve(intentId: string, stripeAccountId: string): Promise<Stripe.PaymentIntent> {
        // The client sends a request again while Stripe can't be reached (maxNetworkRetries), with the same key.
        return this.stripe.api().paymentIntents.retrieve(intentId, {}, { stripeAccount: stripeAccountId });
    }
}

export function refundState(refund: Pick<Stripe.Refund, 'status'>): 'Settled' | 'Failed' | 'Pending' {
    return refund.status === 'succeeded' ? 'Settled' : refund.status === 'failed' || refund.status === 'canceled' ? 'Failed' : 'Pending';
}
