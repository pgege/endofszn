import { HealthModule, LiveEventsModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { config } from './config';
import { PrismaService } from './database/prisma.service';
import { DomainsService } from './domains/domains.service';
import { MessagingResolvers } from './graphql/resolvers';
import { EventsController } from './internal/events.controller';
import { GraphqlController } from './internal/graphql.controller';
import { DigestsService } from './pipeline/digests.service';
import { EventsService } from './pipeline/events.service';
import { InboxService } from './pipeline/inbox.service';
import { NotifyService } from './pipeline/notify.service';
import { PreferencesService } from './pipeline/preferences.service';
import { RulesService } from './pipeline/rules.service';
import { PlatformSettingsService } from './platform/platform-settings.service';
import { QueuesService } from './queues/queues.service';
import { SendService } from './sending/send.service';
import { SendingSettingsService } from './sending/sending-settings.service';
import { CommerceClient } from './stores/commerce.client';
import { WebhooksController } from './webhooks/webhooks.controller';
import { WebhooksService } from './webhooks/webhooks.service';

@Module({
  imports: [HealthModule.register('messaging', 'api/messaging'), LiveEventsModule.forRoot({ service: 'messaging', redis: config.redis })],
  controllers: [EventsController, GraphqlController, WebhooksController],
  providers: [
    PrismaService,
    QueuesService,
    CommerceClient,
    DomainsService,
    RulesService,
    PreferencesService,
    InboxService,
    EventsService,
    NotifyService,
    DigestsService,
    SendService,
    SendingSettingsService,
    PlatformSettingsService,
    WebhooksService,
    MessagingResolvers,
  ],
})
export class AppModule {}
