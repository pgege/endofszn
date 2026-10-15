import { OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, PluginCommonModule, SearchService, VendurePlugin } from '@vendure/core';
import { TenantSessionsService } from '../tenancy/services/tenant-sessions.service';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { storesAdminApiExtensions } from './api/api-extensions';
import { StorefrontController } from './api/storefront.controller';
import { StoresAdminResolver } from './api/stores-admin.resolver';
import { StoreDomain } from './entities/store-domain.entity';
import { StoreDomainService } from './services/store-domain.service';
import { StoreProfileService } from './services/store-profile.service';
import { StoreProvisioningService } from './services/store-provisioning.service';
import { StoreEvent } from './store.events';

@VendurePlugin({
    imports: [PluginCommonModule, TenancyPlugin],
    entities: [StoreDomain],
    providers: [StoreDomainService, StoreProfileService, StoreProvisioningService],
    exports: [StoreDomainService, StoreProfileService, StoreProvisioningService],
    controllers: [StorefrontController],
    adminApiExtensions: { schema: storesAdminApiExtensions, resolvers: [StoresAdminResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class StoresPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private sessions: TenantSessionsService,
        private domains: StoreDomainService,
        private search: SearchService,
    ) {}

    onApplicationBootstrap() {
        this.eventBus.ofType(StoreEvent).subscribe(event => {
            this.afterCommit(event).catch(error =>
                Logger.error(`Follow-up to the ${event.type} store ${event.store.code} failed: ${String(error)}`, 'StoresPlugin'),
            );
        });
    }

    private async afterCommit(event: StoreEvent): Promise<void> {
        if (event.type === 'created') {
            await this.sessions.refreshUser(event.ctx, event.actorUserId);
            return;
        }
        const address = event.changes.address;
        if (address) {
            await this.domains.forget(event.store.id, [String(address.before), String(address.after)]);
        }
        if (event.changes.currencyCode) {
            await this.search.reindex(event.ctx);
        }
    }
}
