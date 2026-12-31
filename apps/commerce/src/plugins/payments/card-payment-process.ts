import { OrderProcess, OrderState } from '@vendure/core';
import { CardPaymentService } from './services/card-payments.service';

let cardPayments: CardPaymentService;

/**
 * An order waiting for payment goes back to adding items only when no card payment the shopper authorised is
 * unrecorded or still completing; otherwise the cart could change under money already held for it. Checkout reopens
 * orders with `reopenCheckout`, which records or cancels those payments first.
 */
export const cardPaymentProcess: OrderProcess<OrderState> = {
    init(injector) {
        cardPayments = injector.get(CardPaymentService);
    },
    async onTransitionStart(from, to, { ctx, order }) {
        if (from !== 'ArrangingPayment' || to !== 'AddingItems') return;
        const allowed = await cardPayments.mayReopen(ctx, order);
        return allowed === true ? undefined : allowed;
    },
};
