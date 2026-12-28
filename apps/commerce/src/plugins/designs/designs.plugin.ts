import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { BrandPlugin } from '../brand/brand.plugin';
import { DesignsForwarder, DesignsMountResolver, designsSchema } from './api/designs-mount';

/**
 * Storefront designs as git (the store's computer plan): kaboo-workspace's artifacts GraphQL, kept by the workspace
 * service and mounted here so the dashboard, the assistant and eos use one Admin API, with permissions, approvals and
 * the activity log.
 */
@VendurePlugin({
    imports: [PluginCommonModule, BrandPlugin],
    providers: [DesignsForwarder],
    adminApiExtensions: { schema: designsSchema, resolvers: [DesignsMountResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class DesignsPlugin {}
