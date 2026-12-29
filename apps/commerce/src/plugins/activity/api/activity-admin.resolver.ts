import { Args, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, RequestContext } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { StoreActivityService } from '../services/store-activity.service';

@Resolver()
export class ActivityAdminResolver {
    constructor(private activity: StoreActivityService) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storeActivity(
        @Ctx() ctx: RequestContext,
        @Args() args: { options?: { take?: number; skip?: number; entity?: string; source?: string; runIds?: string[] } },
    ) {
        return this.activity.list(ctx, args.options ?? {});
    }
}
