import { Query, Resolver } from '@nestjs/graphql';
import { Ctx, RequestContext } from '@vendure/core';
import { StoreBrandService } from '../services/store-brand.service';

@Resolver()
export class BrandShopResolver {
    constructor(private brands: StoreBrandService) {}

    @Query()
    storefrontBrand(@Ctx() ctx: RequestContext) {
        return this.brands.forStore(ctx);
    }
}
