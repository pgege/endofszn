import { PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { BrandPlugin } from '../brand/brand.plugin';
import { CheckoutPlugin } from '../checkout/checkout.plugin';
import { StoresPlugin } from '../stores/stores.plugin';
import { TeamPlugin } from '../team/team.plugin';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { InternalMessagingController } from './api/internal-messaging.controller';
import { MessagingForwarder, MessagingMountResolver, messagingSchema } from './api/messaging-mount';
import { MessagingOutbox } from './outbox/messaging-outbox.entity';
import { MessagingOutboxService } from './outbox/messaging-outbox.service';
import { MessagingProducers } from './producers/messaging-producers';

const sweepOutbox = new ScheduledTask({
    id: 'endofszn-messaging-outbox-sweep',
    description: 'Queues messaging events a crash left undelivered, and retries ones whose job gave up',
    schedule: cron => cron.every(1).minutes(),
    async execute({ injector }) {
        return { queued: await injector.get(MessagingOutboxService).sweep() };
    },
});

/**
 * The bridge to the messaging service, which sends every email and keeps every notification. Commerce never sends
 * email: it writes events to an outbox in the same transaction as the change, mounts the messaging GraphQL in the
 * Admin API (so the dashboard, the assistant and eos share one graph, with permissions and the activity log), and
 * tells messaging what it needs to know about a store.
 */
@VendurePlugin({
    imports: [PluginCommonModule, BrandPlugin, CheckoutPlugin, StoresPlugin, TeamPlugin, TenancyPlugin],
    entities: [MessagingOutbox],
    providers: [MessagingOutboxService, MessagingProducers, MessagingForwarder],
    controllers: [InternalMessagingController],
    adminApiExtensions: { schema: messagingSchema, resolvers: [MessagingMountResolver] },
    exports: [MessagingOutboxService],
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        config.schedulerOptions.tasks.push(sweepOutbox);
        return config;
    },
    compatibility: '^3.8.0',
})
export class MessagingPlugin {}
