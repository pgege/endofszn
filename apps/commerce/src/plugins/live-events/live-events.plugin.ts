import { LiveEventsModule } from '@endofszn/service-kit';
import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import cookieSession from 'cookie-session';
import { redisConnection } from '../../redis';
import { CommerceEventPublisher } from './commerce-event-publisher';
import { CommerceEventsController } from './commerce-events.controller';

/** Live UI events over SSE, fanned out across instances through Redis. */
@VendurePlugin({
    imports: [PluginCommonModule, LiveEventsModule.forRoot({ service: 'commerce', redis: redisConnection })],
    controllers: [CommerceEventsController],
    providers: [CommerceEventPublisher],
    configuration: config => {
        const { cookieOptions } = config.authOptions;
        if (cookieOptions && typeof cookieOptions.name === 'object') {
            config.apiOptions.middleware.push(
                { route: 'api/commerce/events', handler: cookieSession({ ...cookieOptions, name: cookieOptions.name.shop }) },
                { route: 'api/commerce/events/admin', handler: cookieSession({ ...cookieOptions, name: cookieOptions.name.admin }) },
            );
        }
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class LiveEventsPlugin {}
