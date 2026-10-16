import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { StoreTaxService, StoreTaxView } from '../services/store-tax.service';
import { TaxRegion } from '../tax-regions';

@Resolver()
export class StoreTaxAdminResolver {
    constructor(private tax: StoreTaxService) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storeTax(@Ctx() ctx: RequestContext): Promise<StoreTaxView> {
        return this.tax.view(ctx);
    }

    @Query()
    @Allow(Permission.Authenticated)
    taxRegions(@Ctx() ctx: RequestContext): Promise<TaxRegion[]> {
        return this.tax.regions(ctx);
    }

    @Mutation()
    @Allow(manageStorePermission.Permission)
    setStoreTaxRate(@Ctx() ctx: RequestContext, @Args() args: { regionCode: string; percentage: number }): Promise<StoreTaxView> {
        return this.tax.setRate(ctx, args.regionCode, args.percentage);
    }

    @Mutation()
    @Allow(manageStorePermission.Permission)
    removeStoreTaxRate(@Ctx() ctx: RequestContext, @Args() args: { regionCode: string }): Promise<StoreTaxView> {
        return this.tax.removeRate(ctx, args.regionCode);
    }
}

@Resolver()
export class StoreTaxShopResolver {
    constructor(private tax: StoreTaxService) {}

    @Query()
    @Allow(Permission.Public)
    availableProvinces(@Args() args: { countryCode: string }): Array<{ code: string; name: string }> {
        return this.tax.provinces(args.countryCode);
    }
}
