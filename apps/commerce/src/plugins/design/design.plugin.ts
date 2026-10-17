import { PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { designAdminApiExtensions, designShopApiExtensions } from './api/api-extensions';
import { DesignAdminResolver } from './api/design-admin.resolver';
import { DesignShopResolver } from './api/design-shop.resolver';
import { StoreDesign } from './entities/store-design.entity';
import { StoreDesignRevision } from './entities/store-design-revision.entity';
import { BrandKitService } from './services/brand-kit.service';
import { StoreDesignService } from './services/store-design.service';

const publishScheduledDesigns = new ScheduledTask({
    id: 'endofszn-publish-scheduled-designs',
    description: 'Publishes store designs whose scheduled time has come',
    schedule: cron => cron.everyMinute(),
    async execute({ injector }) {
        return injector.get(StoreDesignService).publishDue();
    },
});

/**
 * Store designs as data: brand tokens, sections, navigation and pages validated
 * against the shared section library (`@endofszn/storefront-design`), saved as
 * revisions that never change, with draft, published and scheduled pointers.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [StoreDesign, StoreDesignRevision],
    providers: [StoreDesignService, BrandKitService],
    exports: [StoreDesignService, BrandKitService],
    adminApiExtensions: { schema: designAdminApiExtensions, resolvers: [DesignAdminResolver] },
    shopApiExtensions: { schema: designShopApiExtensions, resolvers: [DesignShopResolver] },
    configuration: config => {
        config.schedulerOptions.tasks.push(publishScheduledDesigns);
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class DesignPlugin {}
