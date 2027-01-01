import { LanguageCode, PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { Kind } from 'graphql';
import { AssistantPlugin } from '../assistant/assistant.plugin';
import { BrandPlugin } from '../brand/brand.plugin';
import { DesignActionsResolver, DesignActionsService, designActionsSchema } from './api/design-actions';
import { DesignDraftsResolver, designDraftsSchema } from './api/design-drafts';
import { DesignPreviewResolver, designPreviewSchema } from './api/design-preview';
import { DesignsForwarder, DesignsMountResolver, designsSchema } from './api/designs-mount';
import { InternalDesignPreviewsController } from './api/internal-design-previews.controller';
import { DesignRenderTriggers } from './services/design-render-triggers';
import { InternalDesignActivityController } from './api/internal-design-activity.controller';
import { PreviewCartService, previewCartProcess } from './services/preview-carts';

const removePreviewCarts = new ScheduledTask({
    id: 'endofszn-remove-preview-carts',
    description: "Removes carts made in designs' previews after a day",
    schedule: cron => cron.every(1).hours(),
    async execute({ injector }) {
        return injector.get(PreviewCartService).removeOld();
    },
});

/**
 * Storefront designs as git (the store's computer plan): kaboo-workspace's artifacts GraphQL, kept by the workspace
 * service and mounted here so the dashboard, the assistant and eos use one Admin API, with permissions, approvals and
 * the activity log. Carts made in a preview never reach payment.
 */
@VendurePlugin({
    imports: [PluginCommonModule, BrandPlugin, AssistantPlugin],
    providers: [DesignsForwarder, DesignActionsService, DesignRenderTriggers, PreviewCartService],
    controllers: [InternalDesignActivityController, InternalDesignPreviewsController],
    adminApiExtensions: { schema: { kind: Kind.DOCUMENT, definitions: [...designsSchema.definitions, ...designPreviewSchema.definitions, ...designActionsSchema.definitions, ...designDraftsSchema.definitions] }, resolvers: [DesignsMountResolver, DesignPreviewResolver, DesignActionsResolver, DesignDraftsResolver] },
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        config.schedulerOptions.tasks.push(removePreviewCarts);
        config.orderOptions.process = [...(config.orderOptions.process ?? []), previewCartProcess];
        (config.customFields.Order ??= []).push({
            name: 'previewDesign',
            type: 'string',
            nullable: true,
            internal: true,
            label: [{ languageCode: LanguageCode.en, value: 'Preview of design' }],
            description: [{ languageCode: LanguageCode.en, value: "The design commit whose preview made this cart; such carts never reach payment" }],
        });
        return config;
    },
    compatibility: '^3.8.0',
})
export class DesignsPlugin {}
