import { PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { analyticsAdminApiExtensions, analyticsShopApiExtensions } from './api/api-extensions';
import { AnalyticsAdminResolver } from './api/analytics-admin.resolver';
import { AnalyticsShopResolver } from './api/analytics-shop.resolver';
import { StorefrontEvent } from './entities/storefront-event.entity';
import { StorefrontAnalyticsService } from './services/storefront-analytics.service';

const removeOldStorefrontEvents = new ScheduledTask({
    id: 'endofszn-remove-old-storefront-events',
    description: 'Deletes storefront analytics events older than 90 days',
    schedule: cron => cron.everyDayAt(4, 30),
    async execute({ injector }) {
        return injector.get(StorefrontAnalyticsService).removeOld();
    },
});

/**
 * First-party storefront analytics: the funnel's events and Core Web Vitals
 * from real visits, recorded only with the visitor's consent where it's
 * needed, kept 90 days, and read per store on the Insights page.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [StorefrontEvent],
    providers: [StorefrontAnalyticsService],
    exports: [StorefrontAnalyticsService],
    adminApiExtensions: {
        schema: analyticsAdminApiExtensions,
        resolvers: [AnalyticsAdminResolver],
    },
    shopApiExtensions: {
        schema: analyticsShopApiExtensions,
        resolvers: [AnalyticsShopResolver],
    },
    configuration: config => {
        config.schedulerOptions.tasks.push(removeOldStorefrontEvents);
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class AnalyticsPlugin {}
