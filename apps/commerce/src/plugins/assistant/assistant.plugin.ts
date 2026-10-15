import { OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, LogoutEvent, PluginCommonModule, ScheduledTask, SessionService, VendurePlugin } from '@vendure/core';
import { AssistantGuardPlugin } from './api/assistant-guard.apollo-plugin';
import { InternalAssistantSessionsController } from './api/internal-assistant-sessions.controller';
import { AssistantSession } from './entities/assistant-session.entity';
import { AssistantMcpController } from './mcp/assistant-mcp.controller';
import { AssistantMcpService } from './mcp/assistant-mcp.service';
import { AssistantSchemaService } from './mcp/assistant-schema.service';
import { AssistantSessionService } from './services/assistant-session.service';

const assistantGuard = new AssistantGuardPlugin();

const endExpiredAssistantSessions = new ScheduledTask({
    id: 'endofszn-end-expired-assistant-sessions',
    description: 'Ends assistant sessions after their 15 minutes',
    schedule: cron => cron.every(5).minutes(),
    async execute({ injector }) {
        return { ended: await injector.get(AssistantSessionService).cleanExpired() };
    },
});

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [AssistantSession],
    providers: [AssistantSessionService, AssistantSchemaService, AssistantMcpService],
    exports: [AssistantSessionService, AssistantSchemaService],
    controllers: [InternalAssistantSessionsController, AssistantMcpController],
    configuration: config => {
        config.apiOptions.apolloServerPlugins.push(assistantGuard);
        config.schedulerOptions.tasks.push(endExpiredAssistantSessions);
        return config;
    },
    compatibility: '^3.8.0',
})
export class AssistantPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private sessionService: SessionService,
        private assistants: AssistantSessionService,
    ) {}

    onApplicationBootstrap() {
        assistantGuard.init(this.sessionService, this.assistants);
        this.eventBus.ofType(LogoutEvent).subscribe(event => {
            const parent = event.ctx.session?.id;
            if (parent) {
                this.assistants
                    .revokeForParent(parent)
                    .catch(error => Logger.error(`Ending assistant sessions after a sign-out failed: ${String(error)}`, 'AssistantPlugin'));
            }
        });
    }
}
