import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { brandAdminApiExtensions, brandShopApiExtensions } from './api/api-extensions';
import { BrandAdminResolver } from './api/brand-admin.resolver';
import { BrandShopResolver } from './api/brand-shop.resolver';
import { StoreBrand } from './entities/store-brand.entity';
import { BrandKitService } from './services/brand-kit.service';
import { StoreBrandService } from './services/store-brand.service';

/**
 * The store's brand (Settings > Brand): logo, colours, fonts and corner radius, used by the checkout, emails,
 * EndofSzn's standard storefront and new studio designs. Also reads a brand from a website and adds pictures
 * from public addresses to the store's Assets.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [StoreBrand],
    providers: [StoreBrandService, BrandKitService],
    exports: [StoreBrandService, BrandKitService],
    adminApiExtensions: { schema: brandAdminApiExtensions, resolvers: [BrandAdminResolver] },
    shopApiExtensions: { schema: brandShopApiExtensions, resolvers: [BrandShopResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class BrandPlugin {}
