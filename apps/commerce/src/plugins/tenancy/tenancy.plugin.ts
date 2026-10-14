import { APP_INTERCEPTOR } from '@nestjs/core';
import { LanguageCode, PluginCommonModule, VendurePlugin } from '@vendure/core';
import { InternalMerchantsController } from './internal-merchants.controller';
import { MerchantProvisioningService } from './merchant-provisioning.service';
import { OidcAdminAuthenticationStrategy } from './oidc-admin.strategy';
import { OidcShopAuthenticationStrategy } from './oidc-shop.strategy';
import { ShopperSessionModule } from './shopper-session';
import { ShopperSessionController } from './shopper-session.controller';
import { StorefrontController } from './storefront.controller';
import { TenantScopeInterceptor } from './tenant-scope.interceptor';
import { NoCrossTenantAssignmentStrategy, SignedInCheckoutOnlyStrategy } from './tenant-strategies';

/**
 * One Vendure channel per merchant, with separate customer accounts, sessions
 * bound to the merchant that issued them, and no shop traffic on the default
 * channel. Every sign-in, for shoppers and administrators, goes through the
 * identity provider: Vendure's password login is not configured on either API.
 */
@VendurePlugin({
    imports: [PluginCommonModule, ShopperSessionModule],
    providers: [MerchantProvisioningService, { provide: APP_INTERCEPTOR, useClass: TenantScopeInterceptor }],
    controllers: [StorefrontController, ShopperSessionController, InternalMerchantsController],
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        config.authOptions.shopAuthenticationStrategy = [new OidcShopAuthenticationStrategy()];
        config.authOptions.adminAuthenticationStrategy = [new OidcAdminAuthenticationStrategy()];
        config.authOptions.customerChannelAssignmentStrategy = new NoCrossTenantAssignmentStrategy();
        config.orderOptions.guestCheckoutStrategy = new SignedInCheckoutOnlyStrategy();
        config.customFields.Channel.push(
            {
                name: 'storefrontName',
                type: 'string',
                public: true,
                nullable: true,
                label: [{ languageCode: LanguageCode.en, value: 'Storefront name' }],
            },
            {
                name: 'storefrontDomains',
                type: 'string',
                list: true,
                public: false,
                nullable: true,
                label: [{ languageCode: LanguageCode.en, value: 'Storefront domains' }],
            },
        );
        return config;
    },
    compatibility: '^3.8.0',
})
export class TenancyPlugin {}
