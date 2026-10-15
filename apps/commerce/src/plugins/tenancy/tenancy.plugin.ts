import { OnApplicationBootstrap } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { LanguageCode, PluginCommonModule, ProcessContext, VendurePlugin } from '@vendure/core';
import { OidcAdminAuthenticationStrategy } from './oidc-admin.strategy';
import { OidcShopAuthenticationStrategy } from './oidc-shop.strategy';
import { ShopperSessionModule } from './shopper-session';
import { PlatformContextService } from './services/platform-context.service';
import { TenantRolesService } from './services/tenant-roles.service';
import { TenantSessionsService } from './services/tenant-sessions.service';
import { ShopperSessionController } from './shopper-session.controller';
import { StorefrontController } from './storefront.controller';
import { manageStorePermission } from './tenant-permissions';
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
    providers: [
        PlatformContextService,
        TenantRolesService,
        TenantSessionsService,
        { provide: APP_INTERCEPTOR, useClass: TenantScopeInterceptor },
    ],
    exports: [PlatformContextService, TenantRolesService, TenantSessionsService],
    controllers: [StorefrontController, ShopperSessionController],
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        config.authOptions.shopAuthenticationStrategy = [new OidcShopAuthenticationStrategy()];
        config.authOptions.adminAuthenticationStrategy = [new OidcAdminAuthenticationStrategy()];
        config.authOptions.customerChannelAssignmentStrategy = new NoCrossTenantAssignmentStrategy();
        config.orderOptions.guestCheckoutStrategy = new SignedInCheckoutOnlyStrategy();
        config.authOptions.customPermissions.push(manageStorePermission);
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
export class TenancyPlugin implements OnApplicationBootstrap {
    constructor(
        private processContext: ProcessContext,
        private roles: TenantRolesService,
    ) {}

    async onApplicationBootstrap() {
        if (this.processContext.isServer) {
            await this.roles.ensureBaseMerchantRole();
            await this.roles.syncStoreRoles();
        }
    }
}
