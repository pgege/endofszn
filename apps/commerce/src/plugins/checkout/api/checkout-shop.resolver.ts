import { Args, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Order, Permission, RequestContext } from '@vendure/core';
import { OrderStatusLink, OrderStatusService } from '../services/order-status.service';

@Resolver()
export class CheckoutShopResolver {
    constructor(private status: OrderStatusService) {}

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
