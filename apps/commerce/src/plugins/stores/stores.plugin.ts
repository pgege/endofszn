import { OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, PluginCommonModule, VendurePlugin } from '@vendure/core';
import { filter } from 'rxjs/operators';
import { TenantSessionsService } from '../tenancy/services/tenant-sessions.service';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { storesAdminApiExtensions } from './api/api-extensions';
import { StoresAdminResolver } from './api/stores-admin.resolver';
import { StoreProvisioningService } from './services/store-provisioning.service';
import { StoreEvent } from './store.events';

@VendurePlugin({
    imports: [PluginCommonModule, TenancyPlugin],
    providers: [StoreProvisioningService],
    exports: [StoreProvisioningService],
    adminApiExtensions: { schema: storesAdminApiExtensions, resolvers: [StoresAdminResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class StoresPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private sessions: TenantSessionsService,
    ) {}

    onApplicationBootstrap() {
        this.eventBus
            .ofType(StoreEvent)
            .pipe(filter(event => event.type === 'created'))
            .subscribe(event => void this.sessions.refreshUser(event.ctx, event.actorUserId));
    }
}
