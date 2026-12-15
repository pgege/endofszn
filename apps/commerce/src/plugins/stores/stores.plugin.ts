import { OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService, EventBus, Logger, PluginCommonModule, ProcessContext, SearchService, TaxRate, VendurePlugin } from '@vendure/core';
import { delay } from 'rxjs';
import { getMetadataArgsStorage } from 'typeorm';
import { TenantSessionsService } from '../tenancy/services/tenant-sessions.service';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { storesAdminApiExtensions, storesShopApiExtensions } from './api/api-extensions';
import { StoreTaxAdminResolver, StoreTaxShopResolver } from './api/store-tax.resolver';
import { StorefrontController } from './api/storefront.controller';
import { StoresAdminResolver } from './api/stores-admin.resolver';
import { StoreDomain } from './entities/store-domain.entity';
import { ReferenceDataService } from './services/reference-data.service';
import { StoreDomainService } from './services/store-domain.service';
import { StoreProfileService } from './services/store-profile.service';
import { StoreProvisioningService } from './services/store-provisioning.service';
import { StoreTaxService } from './services/store-tax.service';
import { StoreTaxZoneStrategy } from './store-tax-zone.strategy';
import { StoreEvent, StoreTaxEvent } from './store.events';

const rateColumn = getMetadataArgsStorage().columns.find(column => column.target === TaxRate && column.propertyName === 'value');
Object.assign(rateColumn?.options ?? {}, { precision: 6, scale: 3 });

@VendurePlugin({
    imports: [PluginCommonModule, TenancyPlugin],
    entities: [StoreDomain],
    providers: [StoreDomainService, StoreTaxService, StoreProfileService, StoreProvisioningService, ReferenceDataService],
    exports: [StoreDomainService, StoreTaxService, StoreProfileService, StoreProvisioningService],
    controllers: [StorefrontController],
    adminApiExtensions: { schema: storesAdminApiExtensions, resolvers: [StoresAdminResolver, StoreTaxAdminResolver] },
    shopApiExtensions: { schema: storesShopApiExtensions, resolvers: [StoreTaxShopResolver] },
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        config.taxOptions.taxZoneStrategy = new StoreTaxZoneStrategy();
        return config;
    },
    compatibility: '^3.8.0',
})
export class StoresPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private config: ConfigService,
        private processContext: ProcessContext,
        private sessions: TenantSessionsService,
        private domains: StoreDomainService,
        private tax: StoreTaxService,
        private search: SearchService,
        private referenceData: ReferenceDataService,
    ) {}

    async onApplicationBootstrap() {
        this.eventBus.ofType(StoreEvent).subscribe(event => {
            this.afterCommit(event).catch(error =>
                Logger.error(`Follow-up to the ${event.type} store ${event.store.code} failed: ${String(error)}`, 'StoresPlugin'),
            );
        });
        this.eventBus
            .ofType(StoreTaxEvent)
            .pipe(delay((this.config.entityOptions.taxRateCacheTtl ?? 30_000) + 2_000))
            .subscribe(event => {
                this.search.reindex(event.ctx).catch(error => Logger.error(`Reindexing ${event.store.code} failed: ${String(error)}`, 'StoresPlugin'));
            });
        if (this.processContext.isServer) {
            await this.referenceData.ensure();
            await this.tax.alignRegions();
            await this.tax.alignStores();
        }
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
        if (event.changes.currencyCode || event.changes.sellingRegion || event.changes.pricesIncludeTax) {
            await this.search.reindex(event.ctx);
        }
    }
}
