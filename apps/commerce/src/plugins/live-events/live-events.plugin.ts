import { LiveEventsModule } from '@endofszn/service-kit';
import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { redisConnection } from '../../redis';
import { CommerceEventPublisher } from './commerce-event-publisher';
import { CommerceEventsController } from './commerce-events.controller';

/** Live UI events over SSE, fanned out across instances through Redis. */
@VendurePlugin({
    imports: [PluginCommonModule, LiveEventsModule.forRoot({ service: 'commerce', redis: redisConnection })],
    controllers: [CommerceEventsController],
    providers: [CommerceEventPublisher],
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class LiveEventsPlugin {}
