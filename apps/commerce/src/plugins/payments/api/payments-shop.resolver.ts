import { Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';
import { StripeCheckoutService, StripePaymentIntentView } from '../services/stripe-checkout.service';

@Resolver()
export class PaymentsShopResolver {
    constructor(private checkout: StripeCheckoutService) {}

    @Mutation()
    @Transaction()
    @Allow(Permission.Owner)
    createStripePaymentIntent(@Ctx() ctx: RequestContext): Promise<StripePaymentIntentView | null> {
        return this.checkout.createIntent(ctx);
    }
}
