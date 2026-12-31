import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Order, Permission, RequestContext } from '@vendure/core';
import { CardPaymentOutcome, CardPaymentService, CardPaymentStart } from '../services/card-payments.service';

@Resolver()
export class PaymentsShopResolver {
    constructor(private cardPayments: CardPaymentService) {}

    // Each runs in its own transaction under a lock on the order (CardPaymentService), not the request's.
    @Mutation()
    @Allow(Permission.Owner)
    createStripePaymentIntent(@Ctx() ctx: RequestContext, @Args() args: { expectedTotal: number; humanCheckToken?: string | null }): Promise<CardPaymentStart | null> {
        return this.cardPayments.start(ctx, args.expectedTotal, args.humanCheckToken);
    }

    @Mutation()
    @Allow(Permission.Owner)
    completeCardPayment(@Ctx() ctx: RequestContext, @Args() args: { paymentIntentId: string }): Promise<CardPaymentOutcome> {
        return this.cardPayments.completeForShopper(ctx, args.paymentIntentId);
    }

    @Mutation()
    @Allow(Permission.Owner)
    reopenCheckout(@Ctx() ctx: RequestContext): Promise<Order> {
        return this.cardPayments.reopen(ctx);
    }
}
