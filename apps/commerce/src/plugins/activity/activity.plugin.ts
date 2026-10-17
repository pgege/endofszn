import { OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, PluginCommonModule, ProcessContext, RequestContext, ScheduledTask, VendureEvent, VendurePlugin } from '@vendure/core';
import { merge } from 'rxjs';
import { activityAdminApiExtensions } from './api/api-extensions';
import { ActivityAdminResolver } from './api/activity-admin.resolver';
import { StoreAuditEvent } from './entities/store-audit-event.entity';
import { PreviousPricesSubscriber } from './previous-prices.subscriber';
import { RECORDED_EVENTS, SCHEDULED_TASK_EVENTS, StoreActivityService } from './services/store-activity.service';

const removeExpiredActivity = new ScheduledTask({
    id: 'endofszn-remove-expired-activity',
    description: 'Removes store activity older than a year',
    schedule: cron => cron.everyDayAt(3, 30),
    async execute({ injector }) {
        return { removed: await injector.get(StoreActivityService).removeExpired() };
    },
});

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [StoreAuditEvent],
    providers: [StoreActivityService],
    exports: [StoreActivityService],
    adminApiExtensions: { schema: activityAdminApiExtensions, resolvers: [ActivityAdminResolver] },
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        const subscribers = config.dbConnectionOptions.subscribers;
        Object.assign(config.dbConnectionOptions, {
            subscribers: [...(Array.isArray(subscribers) ? subscribers : []), PreviousPricesSubscriber],
        });
        config.schedulerOptions.tasks.push(removeExpiredActivity);
        return config;
    },
    compatibility: '^3.8.0',
})
export class ActivityPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private processContext: ProcessContext,
        private activity: StoreActivityService,
    ) {}

    onApplicationBootstrap() {
        const events = this.processContext.isServer ? RECORDED_EVENTS : SCHEDULED_TASK_EVENTS;
        merge(...events.map(type => this.eventBus.ofType(type as never))).subscribe((event: VendureEvent) => {
            this.activity
                .onEvent(event as VendureEvent & { ctx: RequestContext })
                .catch(error => Logger.error(`Recording activity failed: ${String(error)}`, 'ActivityPlugin'));
        });
    }
}
