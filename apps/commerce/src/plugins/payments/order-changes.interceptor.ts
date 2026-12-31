import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { ActiveOrderService, internal_getRequestContext } from '@vendure/core';
import { GraphQLResolveInfo } from 'graphql';
import { from, Observable, switchMap } from 'rxjs';
import { CardPaymentService } from './services/card-payments.service';

/** Shop mutations that change an order's total or who pays for it. Vendure allows them while it waits for payment. */
const CHANGES = new Set(['setOrderShippingAddress', 'setOrderBillingAddress', 'setOrderShippingMethod', 'applyCouponCode', 'removeCouponCode', 'setCustomerForOrder']);

/**
 * A change to an order that's waiting for payment reopens it first (`reopenCheckout`), so the card payment made for the
 * old total is recorded (when the shopper already authorised it, which places the order) or cancelled, never charged
 * for a cart that changed after it.
 */
@Injectable()
export class OrderChangesInterceptor implements NestInterceptor {
    constructor(
        private activeOrders: ActiveOrderService,
        private cardPayments: CardPaymentService,
    ) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        if (context.getType<string>() !== 'graphql') {
            return next.handle();
        }
        const info = context.getArgByIndex(3) as GraphQLResolveInfo | undefined;
        if (!info || info.parentType?.name !== 'Mutation' || !CHANGES.has(info.fieldName)) {
            return next.handle();
        }
        const req = context.getArgByIndex(2)?.req;
        const ctx = req ? internal_getRequestContext(req, context) : undefined;
        if (ctx?.apiType !== 'shop' || !ctx.session) {
            return next.handle();
        }
        return from(this.reopenIfPaying(ctx)).pipe(switchMap(() => next.handle()));
    }

    private async reopenIfPaying(ctx: NonNullable<ReturnType<typeof internal_getRequestContext>>): Promise<void> {
        const order = await this.activeOrders.getActiveOrder(ctx, undefined);
        if (order?.state === 'ArrangingPayment') {
            await this.cardPayments.reopen(ctx);
        }
    }
}
