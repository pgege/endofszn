import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Permission, RequestContext } from '@vendure/core';
import { BrowserSessionsService, OpenBrowserInput } from '../services/browser-sessions.service';
import { BrowserAction } from '../services/page-driver';
import { WebSearchInput, WebSearchService } from '../services/web-search.service';

@Resolver()
export class WebResolver {
    constructor(
        private search: WebSearchService,
        private browsers: BrowserSessionsService,
    ) {}

    @Query()
    @Allow(Permission.Authenticated)
    webSearch(@Ctx() ctx: RequestContext, @Args() args: WebSearchInput) {
        return this.search.search(ctx, args);
    }

    @Query()
    @Allow(Permission.Authenticated)
    browserRead(@Ctx() ctx: RequestContext, @Args() args: { session: ID; offset?: number | null }) {
        return this.browsers.read(ctx, args.session, args.offset ?? 0);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    openBrowser(@Ctx() ctx: RequestContext, @Args() args: OpenBrowserInput) {
        return this.browsers.open(ctx, args);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    browserAct(@Ctx() ctx: RequestContext, @Args() args: { session: ID; action: BrowserAction; screenshot?: boolean | null }) {
        return this.browsers.act(ctx, args.session, args.action, args.screenshot ?? true);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    browserLook(@Ctx() ctx: RequestContext, @Args() args: { session: ID; fullPage?: boolean | null; ref?: string | null }) {
        return this.browsers.look(ctx, args.session, args);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    closeBrowser(@Ctx() ctx: RequestContext, @Args() args: { session: ID }) {
        return this.browsers.close(ctx, args.session);
    }
}
