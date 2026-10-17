import { Args, Query, Resolver } from '@nestjs/graphql';
import { Ctx, RequestContext } from '@vendure/core';
import { StoreDesignService } from '../services/store-design.service';

@Resolver()
export class DesignShopResolver {
    constructor(private designs: StoreDesignService) {}

    @Query()
    storefrontDesign(@Ctx() ctx: RequestContext, @Args() args: { previewToken?: string | null; visitorId?: string | null }) {
        return this.designs.storefrontDesign(ctx, args.previewToken, args.visitorId);
    }
}
