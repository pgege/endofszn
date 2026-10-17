import { Args, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';
import { StorefrontAnalyticsService } from '../services/storefront-analytics.service';

@Resolver()
export class AnalyticsAdminResolver {
    constructor(private analytics: StorefrontAnalyticsService) {}

    @Query()
    @Allow(Permission.ReadOrder)
    storefrontFunnel(@Ctx() ctx: RequestContext, @Args() args: { days?: number | null }) {
        return this.analytics.funnel(ctx, args.days);
    }

    @Query()
    @Allow(Permission.ReadOrder)
    storefrontWebVitals(@Ctx() ctx: RequestContext, @Args() args: { days?: number | null }) {
        return this.analytics.webVitals(ctx, args.days);
    }
}
