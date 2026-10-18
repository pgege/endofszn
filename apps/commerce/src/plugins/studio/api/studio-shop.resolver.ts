import { Args, Query, Resolver } from '@nestjs/graphql';
import { Ctx, RequestContext } from '@vendure/core';
import { DesignContentService } from '../services/design-content.service';
import { previewGrantOf } from '../services/preview-carts';

@Resolver()
export class StudioShopResolver {
    constructor(private content: DesignContentService) {}

    @Query()
    storefrontContent(@Ctx() ctx: RequestContext, @Args() args: { design?: string | null }) {
        return args.design ? this.content.forShop(ctx, args.design, previewGrantOf(ctx)) : null;
    }
}
