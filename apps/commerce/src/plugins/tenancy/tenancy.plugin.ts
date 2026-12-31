import { OnApplicationBootstrap } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { LanguageCode, PluginCommonModule, ProcessContext, Role, VendurePlugin } from '@vendure/core';
import { Index } from 'typeorm';
import { AdminSessionController } from './admin-session.controller';
import { StoreTaxCategory } from './entities/store-tax-category.entity';
import { OidcAdminAuthenticationStrategy } from './oidc-admin.strategy';
import { OidcShopAuthenticationStrategy } from './oidc-shop.strategy';
import { ShopperSessionModule } from './shopper-session';
import { PlatformContextService } from './services/platform-context.service';
import { TenantRolesService } from './services/tenant-roles.service';
import { TenantSessionsService } from './services/tenant-sessions.service';
import { ShopperSessionController } from './shopper-session.controller';
import { manageMarketingPermission, manageStorePermission } from './tenant-permissions';
import { TenantScopeInterceptor } from './tenant-scope.interceptor';
import { NoCrossTenantAssignmentStrategy, StoreGuestCheckoutStrategy } from './tenant-strategies';

Index('IDX_role_code', ['code'], { unique: true })(Role);

/**
 * One Vendure channel per merchant, with separate customer accounts, sessions
 * bound to the merchant that issued them, and no shop traffic on the default
 * channel. Every sign-in, for shoppers and administrators, goes through the
 * identity provider: Vendure's password login is not configured on either API.
 */
@VendurePlugin({
    imports: [PluginCommonModule, ShopperSessionModule],
    entities: [StoreTaxCategory],
    providers: [
        PlatformContextService,
        TenantRolesService,
        TenantSessionsService,
        { provide: APP_INTERCEPTOR, useClass: TenantScopeInterceptor },
    ],
    exports: [PlatformContextService, TenantRolesService, TenantSessionsService],
    controllers: [ShopperSessionController, AdminSessionController],
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        config.authOptions.shopAuthenticationStrategy = [new OidcShopAuthenticationStrategy()];
        config.authOptions.adminAuthenticationStrategy = [new OidcAdminAuthenticationStrategy()];
        config.authOptions.customerChannelAssignmentStrategy = new NoCrossTenantAssignmentStrategy();
        config.orderOptions.guestCheckoutStrategy = new StoreGuestCheckoutStrategy();
        config.authOptions.customPermissions.push(manageStorePermission, manageMarketingPermission);
        config.customFields.Customer.push({
            name: 'guestCheckout',
            type: 'boolean',
            defaultValue: false,
            internal: true,
        });
        config.customFields.Channel.push({
            name: 'storefrontName',
            type: 'string',
            public: true,
            nullable: true,
            label: [{ languageCode: LanguageCode.en, value: 'Storefront name' }],
        });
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
