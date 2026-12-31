import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Ctx, RequestContext } from '@vendure/core';
import type { Request } from 'express';
import { isPreviewRequest } from '../../designs/services/preview-carts';
import { StorefrontAnalyticsService, StorefrontEventInput } from '../services/storefront-analytics.service';

@Resolver()
export class AnalyticsShopResolver {
    constructor(private analytics: StorefrontAnalyticsService) {}

    /**
     * Whether the visitor is asked for consent: by country on live sites; always in a design's preview, so the
     * merchant sees the banner wherever they are and the page checks (run from a US browser) can test it.
     */
    @Query()
    storefrontAnalytics(@Ctx() ctx: RequestContext, @Context('req') req: Request) {
        const country = req.headers['cloudfront-viewer-country'];
        return {
            consentRequired: isPreviewRequest(ctx) || this.analytics.consentRequired(Array.isArray(country) ? country[0] : country),
        };
    }

    @Mutation()
    recordStorefrontEvents(@Ctx() ctx: RequestContext, @Args() args: { events: StorefrontEventInput[] }) {
        if (isPreviewRequest(ctx)) return true;
        return this.analytics.record(ctx, args.events);
    }
}
