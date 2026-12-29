import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Ctx, RequestContext } from '@vendure/core';
import type { Request } from 'express';
import { isPreviewRequest } from '../../designs/services/preview-carts';
import { StorefrontAnalyticsService, StorefrontEventInput } from '../services/storefront-analytics.service';

@Resolver()
export class AnalyticsShopResolver {
    constructor(private analytics: StorefrontAnalyticsService) {}

    @Query()
    storefrontAnalytics(@Context('req') req: Request) {
        const country = req.headers['cloudfront-viewer-country'];
        return {
            consentRequired: this.analytics.consentRequired(Array.isArray(country) ? country[0] : country),
        };
    }

    @Mutation()
    recordStorefrontEvents(@Ctx() ctx: RequestContext, @Args() args: { events: StorefrontEventInput[] }) {
        if (isPreviewRequest(ctx)) return true;
        return this.analytics.record(ctx, args.events);
    }
}
