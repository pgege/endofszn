import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { DesignContentService } from '../services/design-content.service';
import { StudioDeploymentService } from '../services/studio-deployment.service';
import { type StoreDesignFileInput, StudioDesignService } from '../services/studio-design.service';

const OWNERS = manageStorePermission.Permission;

@Resolver()
export class StudioAdminResolver {
    constructor(
        private designs: StudioDesignService,
        private content: DesignContentService,
        private deployments: StudioDeploymentService,
    ) {}

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDeployments(@Ctx() ctx: RequestContext, @Args() args: { design?: string | null; take?: number | null }) {
        return this.deployments.list(ctx, args.design, args.take);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioRouting(@Ctx() ctx: RequestContext) {
        return this.deployments.routing(ctx);
    }

    @Mutation()
    @Allow(OWNERS)
    deployStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { design: string; version?: number | null }) {
        return this.deployments.deploy(ctx, args.design, args.version);
    }

    @Mutation()
    @Allow(OWNERS)
    setLiveStudioDeployment(@Ctx() ctx: RequestContext, @Args() args: { deployment: string }) {
        return this.deployments.setLive(ctx, args.deployment);
    }

    @Mutation()
    @Allow(OWNERS)
    rollBackStudioDeployment(@Ctx() ctx: RequestContext) {
        return this.deployments.rollBack(ctx);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDesigns(@Ctx() ctx: RequestContext, @Args() args: { archived?: boolean | null }) {
        return this.designs.list(ctx, args.archived ?? false);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDesign(@Ctx() ctx: RequestContext, @Args() args: { id: string }) {
        return this.designs.get(ctx, args.id);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDesignVersions(@Ctx() ctx: RequestContext, @Args() args: { design: string; before?: number | null; take?: number | null }) {
        return this.designs.versions(ctx, args.design, args.before, args.take);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDesignPreview(@Ctx() ctx: RequestContext, @Args() args: { design: string; version?: number | null; path?: string | null }) {
        return this.designs.preview(ctx, args.design, args.version, args.path);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDesignCheck(@Ctx() ctx: RequestContext, @Args() args: { design: string; version?: number | null }) {
        return this.designs.checkResult(ctx, args.design, args.version);
    }

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    studioDesignContent(@Ctx() ctx: RequestContext, @Args() args: { design: string; take?: number | null }) {
        return this.content.view(ctx, args.design, args.take ?? 10);
    }

    @Query()
    @Allow(OWNERS)
    storeDesignFiles(@Ctx() ctx: RequestContext, @Args() args: { design: string; version?: number | null }) {
        return this.designs.files(ctx, args.design, args.version);
    }

    @Query()
    @Allow(OWNERS)
    storeDesignFile(@Ctx() ctx: RequestContext, @Args() args: { design: string; path: string; version?: number | null }) {
        return this.designs.file(ctx, args.design, args.path, args.version);
    }

    @Query()
    @Allow(OWNERS)
    storeDesignCodeArchive(@Ctx() ctx: RequestContext, @Args() args: { design: string }) {
        return this.designs.codeArchive(ctx, args.design);
    }

    @Mutation()
    @Allow(OWNERS)
    createStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { name: string; brand?: Record<string, unknown> | null }) {
        return this.designs.create(ctx, args.name, args.brand ? Object.fromEntries(Object.entries(args.brand).filter(([, value]) => value != null)) : null);
    }

    @Mutation()
    @Allow(OWNERS)
    duplicateStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { id: string; name?: string | null }) {
        return this.designs.duplicate(ctx, args.id, args.name);
    }

    @Mutation()
    @Allow(OWNERS)
    renameStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { id: string; name: string }) {
        return this.designs.rename(ctx, args.id, args.name);
    }

    @Mutation()
    @Allow(OWNERS)
    archiveStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { id: string }) {
        return this.designs.setArchived(ctx, args.id, true);
    }

    @Mutation()
    @Allow(OWNERS)
    unarchiveStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { id: string }) {
        return this.designs.setArchived(ctx, args.id, false);
    }

    @Mutation()
    @Allow(OWNERS)
    restoreStudioDesignVersion(@Ctx() ctx: RequestContext, @Args() args: { design: string; version: number }) {
        return this.designs.restore(ctx, args.design, args.version);
    }

    @Mutation()
    @Allow(OWNERS)
    saveStoreDesignFiles(@Ctx() ctx: RequestContext, @Args() args: { design: string; files: StoreDesignFileInput[]; message?: string | null }) {
        return this.designs.save(ctx, args.design, args.files, args.message);
    }

    @Mutation()
    @Allow(OWNERS)
    formatStoreDesignFile(@Ctx() ctx: RequestContext, @Args() args: { design: string; path: string; text: string }) {
        return this.designs.format(ctx, args.design, args.path, args.text);
    }

    @Mutation()
    @Allow(OWNERS)
    warmStudioDesign(@Ctx() ctx: RequestContext, @Args() args: { design: string; for: 'chat' | 'code' }) {
        return this.designs.warm(ctx, args.design, args.for);
    }

    @Mutation()
    @Allow(OWNERS)
    runStudioDesignCheck(@Ctx() ctx: RequestContext, @Args() args: { design: string; version?: number | null }) {
        return this.designs.runCheck(ctx, args.design, args.version);
    }

    @Mutation()
    @Transaction()
    @Allow(OWNERS)
    updateStudioDesignContent(@Ctx() ctx: RequestContext, @Args() args: { design: string; values: unknown; baseRevision?: number | null; message?: string | null }) {
        return this.content.update(ctx, args.design, args.values, args.baseRevision, args.message);
    }

    @Mutation()
    @Transaction()
    @Allow(OWNERS)
    publishStudioDesignContent(@Ctx() ctx: RequestContext, @Args() args: { design: string }) {
        return this.content.publish(ctx, args.design);
    }
}
