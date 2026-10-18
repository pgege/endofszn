import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { BrandKitService } from '../services/brand-kit.service';
import { StoreBrandService, type UpdateStoreBrandInput } from '../services/store-brand.service';

const OWNERS = manageStorePermission.Permission;

@Resolver()
export class BrandAdminResolver {
    constructor(
        private brands: StoreBrandService,
        private brandKits: BrandKitService,
    ) {}

    @Query()
    @Allow(Permission.ReadCatalog, OWNERS)
    storeBrand(@Ctx() ctx: RequestContext) {
        return this.brands.forStore(ctx);
    }

    @Query()
    @Allow(OWNERS)
    async brandKitFromWebsite(@Ctx() ctx: RequestContext, @Args() args: { url: string }) {
        const { suggestedFonts, ...kit } = await this.brandKits.fromWebsite(ctx, args.url);
        return { ...kit, suggestedHeadingFont: suggestedFonts.heading, suggestedBodyFont: suggestedFonts.body };
    }

    @Mutation()
    @Transaction()
    @Allow(OWNERS)
    updateStoreBrand(@Ctx() ctx: RequestContext, @Args() args: { input: UpdateStoreBrandInput }) {
        return this.brands.update(ctx, args.input);
    }

    @Mutation()
    @Transaction()
    @Allow(OWNERS)
    importAssetFromUrl(@Ctx() ctx: RequestContext, @Args() args: { url: string; name?: string | null }) {
        return this.brandKits.importAssetFromUrl(ctx, args.url, args.name);
    }
}
