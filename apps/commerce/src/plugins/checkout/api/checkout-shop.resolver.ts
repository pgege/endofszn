import { Args, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Order, Permission, RequestContext } from '@vendure/core';
import { OrderStatusLink, OrderStatusService } from '../services/order-status.service';
import { StorefrontCartService, StorefrontCartView } from '../services/storefront-cart.service';
import { StorefrontCheckoutService, StorefrontCheckoutView } from '../services/storefront-checkout.service';

@Resolver()
export class CheckoutShopResolver {
    constructor(
        private status: OrderStatusService,
        private storefront: StorefrontCheckoutService,
        private cart: StorefrontCartService,
    ) {}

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
