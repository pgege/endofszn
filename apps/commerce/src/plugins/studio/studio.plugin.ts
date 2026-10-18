import { LanguageCode, PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { studioAdminApiExtensions, studioShopApiExtensions } from './api/api-extensions';
import { InternalStudioActivityController } from './api/internal-studio-activity.controller';
import { StudioAdminResolver } from './api/studio-admin.resolver';
import { StudioShopResolver } from './api/studio-shop.resolver';
import { StudioDesignContent } from './entities/studio-design-content.entity';
import { StudioDesignContentRevision } from './entities/studio-design-content-revision.entity';
import { DesignContentService } from './services/design-content.service';
import { PreviewCartService, previewCartProcess } from './services/preview-carts';
import { StudioAccessService } from './services/studio-access.service';
import { StudioClient } from './services/studio-client';
import { StudioDeploymentService } from './services/studio-deployment.service';
import { StudioDesignService } from './services/studio-design.service';
import { StudioRenderTriggers } from './services/studio-render-triggers';

const removePreviewCarts = new ScheduledTask({
    id: 'endofszn-remove-preview-carts',
    description: "Removes carts made in designs' previews after a day",
    schedule: cron => cron.every(1).hours(),
    async execute({ injector }) {
        return injector.get(PreviewCartService).removeOld();
    },
});

/**
 * The Storefront studio in commerce: the GraphQL facade over the studio service (designs, versions, previews,
 * the Code tab and checks), each design's content, preview carts, and the activity of the builder's versions.
 * The studio decides nothing about people: StudioAccessService does, for the resolvers and the builder's terminal.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [StudioDesignContent, StudioDesignContentRevision],
    controllers: [InternalStudioActivityController],
    providers: [StudioClient, StudioAccessService, StudioDesignService, StudioDeploymentService, DesignContentService, PreviewCartService, StudioRenderTriggers],
    exports: [StudioClient, StudioAccessService, StudioDesignService, StudioDeploymentService, DesignContentService],
    adminApiExtensions: { schema: studioAdminApiExtensions, resolvers: [StudioAdminResolver] },
    dashboard: './dashboard/index.tsx',
    shopApiExtensions: { schema: studioShopApiExtensions, resolvers: [StudioShopResolver] },
    configuration: config => {
        config.schedulerOptions.tasks.push(removePreviewCarts);
        config.orderOptions.process = [...(config.orderOptions.process ?? []), previewCartProcess];
        (config.customFields.Order ??= []).push({
            name: 'previewDesign',
            type: 'string',
            nullable: true,
            internal: true,
            label: [{ languageCode: LanguageCode.en, value: 'Preview of design' }],
            description: [{ languageCode: LanguageCode.en, value: "Set on carts made in a studio design's preview, which never reach payment" }],
        });
        return config;
    },
    compatibility: '^3.8.0',
})
export class StudioPlugin {}
