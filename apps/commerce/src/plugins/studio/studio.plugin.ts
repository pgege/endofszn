import { LanguageCode, PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { BrandPlugin } from '../brand/brand.plugin';
import { InternalStudioActivityController } from './api/internal-studio-activity.controller';
import { StudioForwarder, studioMountExtensions, StudioMountResolver } from './api/studio-mount';
import { PreviewCartService, previewCartProcess } from './services/preview-carts';
import { StudioAccessService } from './services/studio-access.service';
import { StudioClient } from './services/studio-client';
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
 * The Storefront studio in commerce: the studio's own schema mounted into the Admin API (designs, versions,
 * previews, code, checks, commands and deployments, forwarded by one generic resolver), preview carts, and the
 * activity of the builder's versions. The studio decides nothing about people: StudioAccessService does, for the
 * mounted fields and the builder's terminal.
 */
@VendurePlugin({
    imports: [PluginCommonModule, BrandPlugin],
    controllers: [InternalStudioActivityController],
    providers: [StudioClient, StudioAccessService, StudioForwarder, PreviewCartService, StudioRenderTriggers],
    exports: [StudioClient, StudioAccessService],
    adminApiExtensions: { schema: studioMountExtensions, resolvers: [StudioMountResolver] },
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
            description: [{ languageCode: LanguageCode.en, value: "Set on carts made in a studio design's preview, which never reach payment" }],
        });
        return config;
    },
    compatibility: '^3.8.0',
})
export class StudioPlugin {}
