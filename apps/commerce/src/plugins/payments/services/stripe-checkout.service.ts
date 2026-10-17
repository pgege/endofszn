import { Injectable } from '@nestjs/common';
import {
    ActiveOrderService,
    CancelPaymentErrorResult,
    CancelPaymentResult,
    CreatePaymentErrorResult,
    CreatePaymentResult,
    CreateRefundResult,
    Order,
    OrderService,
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
import { STRIPE_CARD_HANDLER } from '../payment-codes';
import { feeAmount, PlatformFeeService } from './platform-fee.service';
import { paymentMethodTypesOf, StorePaymentsService } from './store-payments.service';
import { StripeService, stripeMessage } from './stripe.service';

export interface StripePaymentIntentView {
    paymentIntentId: string;
    clientSecret: string;
    stripeAccountId: string;
    publishableKey: string;
    paymentMethodCode: string;
}

const REUSABLE = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action', 'processing', 'succeeded']);
const UPDATABLE = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

function storedIntentId(order: Order): string | undefined {
    return (order.customFields as { stripePaymentIntentId?: string | null }).stripePaymentIntentId ?? undefined;
}

function descriptorSuffix(orderCode: string): string | undefined {
    const suffix = orderCode.slice(0, 10);
    return /[A-Za-z]/.test(suffix) ? suffix : undefined;
}

@Injectable()
export class StripeCheckoutService {
    private trusted = new Map<string, Stripe.PaymentIntent>();

    constructor(
        private stripe: StripeService,
        private payments: StorePaymentsService,
        private fees: PlatformFeeService,
        private activeOrders: ActiveOrderService,
        private orderService: OrderService,
        private connection: TransactionalConnection,
    ) {}

    async createIntent(ctx: RequestContext): Promise<StripePaymentIntentView | null> {
        const order = await this.activeOrders.getActiveOrder(ctx, undefined);
        if (!order) {
            throw new UserInputError('There is nothing in the cart to pay for');
        }
        if (order.state !== 'ArrangingPayment') {
            throw new UserInputError('Add the address and shipping before paying');
        }
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!this.stripe.configured() || account?.cardPayments !== 'active') {
            return null;
        }
        const paymentMethodCode = await this.cardMethodCode(ctx);
        const amount = order.totalWithTax;
        const currency = order.currencyCode.toLowerCase();
        const fee = feeAmount(amount, await this.fees.forStore(ctx, ctx.channelId));
        const options = { stripeAccount: account.stripeAccountId };
        const api = this.stripe.api();
        try {
            let intent = await this.reusableIntent(api, order, options);
            const changed = intent && (intent.amount !== amount || intent.currency !== currency || (intent.application_fee_amount ?? undefined) !== fee);
            if (intent && changed && UPDATABLE.has(intent.status)) {
                intent = await api.paymentIntents.update(intent.id, { amount, currency, application_fee_amount: fee ?? '' }, options);
            }
            if (!intent) {
                const suffix = descriptorSuffix(order.code);
                intent = await api.paymentIntents.create(
                    {
                        amount,
                        currency,
                        allowed_payment_method_types: paymentMethodTypesOf(account),
                        ...(fee ? { application_fee_amount: fee } : {}),
                        ...(suffix ? { statement_descriptor_suffix: suffix } : {}),
                        metadata: { order_code: order.code, channel_id: String(ctx.channelId) },
                    },
                    { ...options, idempotencyKey: `payment-intent:${order.code}:${amount}:${fee ?? 0}` },
                );
                await this.orderService.updateCustomFields(ctx, order.id, { stripePaymentIntentId: intent.id });
            }
            return {
                paymentIntentId: intent.id,
                clientSecret: intent.client_secret as string,
                stripeAccountId: account.stripeAccountId,
                publishableKey: this.stripe.publishableKey() as string,
                paymentMethodCode,
            };
        } catch (error) {
            if (error instanceof UserInputError) {
                throw error;
            }
            throw new UserInputError(stripeMessage(error));
        }
    }

    async createPayment(
        ctx: RequestContext,
        order: Order,
        amount: number,
        metadata: PaymentMetadata,
    ): Promise<CreatePaymentResult | CreatePaymentErrorResult> {
        const intentId = typeof metadata?.paymentIntentId === 'string' ? metadata.paymentIntentId : '';
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!intentId || !account) {
            return { amount, state: 'Declined', errorMessage: 'The card payment could not be found' };
        }
        if (storedIntentId(order) !== intentId) {
            return { amount, state: 'Declined', errorMessage: 'That card payment belongs to a different order' };
        }
        if (await this.alreadyOnOrder(ctx, order, intentId)) {
            return { amount, state: 'Declined', errorMessage: 'This card payment is already on the order' };
        }
        let intent = this.trusted.get(intentId);
        if (!intent) {
            try {
                intent = await this.stripe.api().paymentIntents.retrieve(intentId, {}, { stripeAccount: account.stripeAccountId });
            } catch (error) {
                return { amount, state: 'Error', errorMessage: stripeMessage(error) };
            }
        }
        if (intent.metadata?.order_code !== order.code || intent.amount !== amount || intent.currency !== order.currencyCode.toLowerCase()) {
            return { amount, state: 'Declined', errorMessage: 'The card payment does not match the order' };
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
            const intent =
                this.trusted.get(payment.transactionId) ??
                (await this.stripe.api().paymentIntents.retrieve(payment.transactionId, {}, { stripeAccount: account.stripeAccountId }));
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
            await this.stripe.api().paymentIntents.cancel(payment.transactionId, {}, { stripeAccount: account.stripeAccountId });
            return { success: true };
        } catch (error) {
            return { success: false, errorMessage: stripeMessage(error) };
        }
    }

    async createRefund(ctx: RequestContext, amount: number, order: Order, payment: Payment): Promise<CreateRefundResult> {
        const account = await this.payments.accountFor(ctx, ctx.channelId);
        if (!account || !payment.transactionId) {
            return { state: 'Failed', metadata: { error: 'The card payment could not be found' } };
        }
        const earlier = await this.connection.getRepository(ctx, Refund).count({ where: { paymentId: payment.id } });
        try {
            const refund = await this.stripe.api().refunds.create(
                { payment_intent: payment.transactionId, amount, refund_application_fee: true, metadata: { order_code: order.code } },
                { stripeAccount: account.stripeAccountId, idempotencyKey: `refund:${String(payment.id)}:${earlier}:${amount}` },
            );
            const state = refund.status === 'succeeded' ? 'Settled' : refund.status === 'failed' || refund.status === 'canceled' ? 'Failed' : 'Pending';
            return { state, transactionId: refund.id, metadata: { stripeRefundId: refund.id } };
        } catch (error) {
            return { state: 'Failed', metadata: { error: stripeMessage(error) } };
        }
    }

    async withTrustedIntent<T>(intent: Stripe.PaymentIntent, work: () => Promise<T>): Promise<T> {
        this.trusted.set(intent.id, intent);
        try {
            return await work();
        } finally {
            this.trusted.delete(intent.id);
        }
    }

    async cardMethodCode(ctx: RequestContext): Promise<string> {
        const methods = await this.connection
            .getRepository(ctx, PaymentMethod)
            .find({ where: { channels: { id: ctx.channelId }, enabled: true } });
        const method = methods.find(candidate => candidate.handler.code === STRIPE_CARD_HANDLER);
        if (!method) {
            throw new UserInputError("This store can't take card payments yet");
        }
        return method.code;
    }

    async alreadyOnOrder(ctx: RequestContext, order: Order, intentId: string): Promise<boolean> {
        await this.connection
            .getRepository(ctx, Order)
            .createQueryBuilder('locked')
            .setLock('pessimistic_write')
            .where('locked.id = :id', { id: order.id })
            .getOne();
        const paid = await this.connection
            .getRepository(ctx, Payment)
            .count({ where: { order: { id: order.id }, transactionId: intentId, state: In(['Authorized', 'Settled']) } });
        return paid > 0;
    }

    private async reusableIntent(
        api: Stripe,
        order: Order,
        options: Stripe.RequestOptions,
    ): Promise<Stripe.PaymentIntent | undefined> {
        const id = storedIntentId(order);
        if (!id) {
            return undefined;
        }
        const intent = await api.paymentIntents.retrieve(id, {}, options);
        return REUSABLE.has(intent.status) ? intent : undefined;
    }
}
