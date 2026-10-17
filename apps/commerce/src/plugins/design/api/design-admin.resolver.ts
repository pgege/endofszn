import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { StoreDesignService, UpdateDesignDraftInput } from '../services/store-design.service';

@Resolver()
export class DesignAdminResolver {
    constructor(private designs: StoreDesignService) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storeDesign(@Ctx() ctx: RequestContext) {
        return this.designs.forStore(ctx);
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    storeDesignRevisions(@Ctx() ctx: RequestContext, @Args() args: { take?: number | null }) {
        return this.designs.revisions(ctx, args.take ?? 20);
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    designSections() {
        return this.designs.library();
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    compareStoreDesignRevisions(@Ctx() ctx: RequestContext, @Args() args: { fromRevisionId: ID; toRevisionId: ID }) {
        return this.designs.compare(ctx, args.fromRevisionId, args.toRevisionId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    updateStoreDesignDraft(@Ctx() ctx: RequestContext, @Args() args: { input: UpdateDesignDraftInput }) {
        return this.designs.updateDraft(ctx, args.input);
    }

    @Mutation()
    @Allow(manageStorePermission.Permission)
    createDesignPreviewLink(@Ctx() ctx: RequestContext, @Args() args: { revisionId?: ID | null }) {
        return this.designs.previewLink(ctx, args.revisionId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    publishStoreDesign(@Ctx() ctx: RequestContext, @Args() args: { revisionId?: ID | null }) {
        return this.designs.publish(ctx, args.revisionId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    scheduleStoreDesign(@Ctx() ctx: RequestContext, @Args() args: { at?: Date | null; revisionId?: ID | null }) {
        return this.designs.schedule(ctx, args.at ? new Date(args.at) : null, args.revisionId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    revertStoreDesign(@Ctx() ctx: RequestContext, @Args() args: { revisionId: ID }) {
        return this.designs.revert(ctx, args.revisionId);
    }
}
