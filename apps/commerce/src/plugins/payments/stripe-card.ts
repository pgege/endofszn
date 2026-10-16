import { LanguageCode, PaymentMethodEligibilityChecker, PaymentMethodHandler } from '@vendure/core';
import { STRIPE_CARD_HANDLER, STRIPE_READY_CHECKER } from './payment-codes';
import { StorePaymentsService } from './services/store-payments.service';
import { StripeCheckoutService } from './services/stripe-checkout.service';

let checkout: StripeCheckoutService;
let payments: StorePaymentsService;

export const stripeCardHandler = new PaymentMethodHandler({
    code: STRIPE_CARD_HANDLER,
    description: [{ languageCode: LanguageCode.en, value: "Card payments through the store's own Stripe account" }],
    args: {},
    init(injector) {
        checkout = injector.get(StripeCheckoutService);
    },
    createPayment: (ctx, order, amount, _args, metadata) => checkout.createPayment(ctx, order, amount, metadata),
    settlePayment: (ctx, _order, payment) => checkout.settlePayment(ctx, payment),
    cancelPayment: (ctx, _order, payment) => checkout.cancelPayment(ctx, payment),
    createRefund: (ctx, _input, amount, order, payment) => checkout.createRefund(ctx, amount, order, payment),
});

export const stripeAccountReadyChecker = new PaymentMethodEligibilityChecker({
    code: STRIPE_READY_CHECKER,
    description: [{ languageCode: LanguageCode.en, value: 'The store has finished setting up card payments' }],
    args: {},
    init(injector) {
        payments = injector.get(StorePaymentsService);
    },
    check: async ctx => ((await payments.canTakeCards(ctx)) ? true : "This store can't take card payments yet"),
});
