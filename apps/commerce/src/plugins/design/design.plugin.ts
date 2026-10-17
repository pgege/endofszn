import { PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { TeamPlugin } from '../team/team.plugin';
import { designAdminApiExtensions, designShopApiExtensions } from './api/api-extensions';
import { DesignAdminResolver } from './api/design-admin.resolver';
import { DesignShopResolver } from './api/design-shop.resolver';
import { StoreDesign } from './entities/store-design.entity';
import { StoreDesignReview } from './entities/store-design-review.entity';
import { StoreDesignRevision } from './entities/store-design-revision.entity';
import { BrandKitService } from './services/brand-kit.service';
import { DesignReviewService } from './services/design-review.service';
import { StoreDesignService } from './services/store-design.service';

const publishScheduledDesigns = new ScheduledTask({
    id: 'endofszn-publish-scheduled-designs',
    description: 'Publishes store designs whose scheduled time has come',
    schedule: cron => cron.everyMinute(),
    async execute({ injector }) {
        return injector.get(StoreDesignService).publishDue();
    },
});

const weeklyDesignBrief = new ScheduledTask({
    id: 'endofszn-weekly-design-brief',
    description: "Queues a check of each live storefront's accessibility, speed and links, which emails the owners a brief",
    schedule: '0 7 * * 1',
    timeout: '10m',
    async execute({ injector }) {
        return injector.get(DesignReviewService).runWeekly();
    },
});

/**
 * Store designs as data: brand tokens, sections, navigation and pages validated
 * against the shared section library (`@endofszn/storefront-design`), saved as
 * revisions that never change, with draft, published and scheduled pointers.
 */
@VendurePlugin({
    imports: [PluginCommonModule, TeamPlugin],
    entities: [StoreDesign, StoreDesignRevision, StoreDesignReview],
    providers: [StoreDesignService, BrandKitService, DesignReviewService],
    exports: [StoreDesignService, BrandKitService, DesignReviewService],
    adminApiExtensions: { schema: designAdminApiExtensions, resolvers: [DesignAdminResolver] },
    shopApiExtensions: { schema: designShopApiExtensions, resolvers: [DesignShopResolver] },
    configuration: config => {
        config.schedulerOptions.tasks.push(publishScheduledDesigns, weeklyDesignBrief);
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class DesignPlugin {}
