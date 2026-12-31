import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Order, Permission, RequestContext, Transaction } from '@vendure/core';
import type { Request, Response } from 'express';
import { CheckoutHandoffService } from '../services/checkout-handoff.service';
import { OrderStatusLink, OrderStatusService } from '../services/order-status.service';
import { StorefrontCartService, StorefrontCartView } from '../services/storefront-cart.service';
import { StorefrontCheckoutService, StorefrontCheckoutView } from '../services/storefront-checkout.service';

@Resolver()
export class CheckoutShopResolver {
    constructor(
        private status: OrderStatusService,
        private storefront: StorefrontCheckoutService,
        private cart: StorefrontCartService,
        private handoff: CheckoutHandoffService,
    ) {}

    @Mutation()
    @Allow(Permission.Public)
    createCheckoutLink(@Ctx() ctx: RequestContext, @Args() args: { returnUrl?: string | null }) {
        return this.handoff.create(ctx, args.returnUrl);
    }

    @Mutation()
    @Allow(Permission.Public)
    createOrdersLink(@Ctx() ctx: RequestContext, @Args() args: { returnUrl?: string | null }) {
        return this.handoff.createOrders(ctx, args.returnUrl);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    redeemCheckoutLink(@Ctx() ctx: RequestContext, @Args() args: { code: string }, @Context('req') req: Request, @Context('res') res: Response) {
        return this.handoff.redeem(ctx, args.code, req, res);
    }

    @Query()
    @Allow(Permission.Public)
    checkoutPreview(@Ctx() ctx: RequestContext) {
        return this.handoff.isPreview(ctx);
    }

    @Query()
    @Allow(Permission.Public)
    storefrontCheckout(@Ctx() ctx: RequestContext): Promise<StorefrontCheckoutView> {
        return this.storefront.view(ctx);
    }

    @Query()
    @Allow(Permission.Public)
    storefrontCart(@Ctx() ctx: RequestContext): Promise<StorefrontCartView> {
        return this.cart.view(ctx);
    }

    @Query()
    @Allow(Permission.Public)
    orderStatus(@Ctx() ctx: RequestContext, @Args() args: { code: string; token: string }): Promise<Order | undefined> {
        return this.status.orderByToken(ctx, args.code, args.token);
    }

    @Query()
    @Allow(Permission.Public)
    orderStatusLink(@Ctx() ctx: RequestContext, @Args() args: { code: string; emailAddress: string }): Promise<OrderStatusLink | undefined> {
        return this.status.linkByEmail(ctx, args.code, args.emailAddress);
    }
}
