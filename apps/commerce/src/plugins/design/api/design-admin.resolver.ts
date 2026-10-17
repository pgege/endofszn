import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { BrandKitService } from '../services/brand-kit.service';
import { DesignExperimentService } from '../services/design-experiment.service';
import { DesignReviewService } from '../services/design-review.service';
import { StoreDesignService, UpdateDesignDraftInput } from '../services/store-design.service';

@Resolver()
export class DesignAdminResolver {
    constructor(
        private designs: StoreDesignService,
        private brandKits: BrandKitService,
        private reviews: DesignReviewService,
        private experiments: DesignExperimentService,
    ) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storeDesignExperiment(@Ctx() ctx: RequestContext) {
        return this.experiments.current(ctx);
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    designExperimentReadiness(@Ctx() ctx: RequestContext) {
        return this.experiments.readiness(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    startStoreDesignExperiment(@Ctx() ctx: RequestContext, @Args() args: { revisionId: ID }) {
        return this.experiments.start(ctx, args.revisionId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    stopStoreDesignExperiment(@Ctx() ctx: RequestContext, @Args() args: { publishVariant: boolean }) {
        return this.experiments.stop(ctx, args.publishVariant);
    }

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
    storeDesignRevision(@Ctx() ctx: RequestContext, @Args() args: { id: ID }) {
        return this.designs.revision(ctx, args.id);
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

    @Query()
    @Allow(manageStorePermission.Permission)
    storeDesignReviews(@Ctx() ctx: RequestContext, @Args() args: { take?: number | null }) {
        return this.reviews.latest(ctx, args.take ?? 5);
    }

    @Mutation()
    @Allow(manageStorePermission.Permission)
    runStoreDesignReview(@Ctx() ctx: RequestContext) {
        return this.reviews.run(ctx, 'on-demand');
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    storeDesignDraftChanges(@Ctx() ctx: RequestContext, @Args() args: { document: unknown }) {
        return this.designs.draftChanges(ctx, args.document);
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    async brandKitFromWebsite(@Ctx() ctx: RequestContext, @Args() args: { url: string }) {
        const { suggestedFonts, ...kit } = await this.brandKits.fromWebsite(ctx, args.url);
        return { ...kit, suggestedHeadingFont: suggestedFonts.heading, suggestedBodyFont: suggestedFonts.body };
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    importDesignImage(@Ctx() ctx: RequestContext, @Args() args: { url: string; name?: string | null }) {
        return this.brandKits.importImage(ctx, args.url, args.name);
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
