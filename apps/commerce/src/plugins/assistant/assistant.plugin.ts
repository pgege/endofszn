import { OnApplicationBootstrap } from '@nestjs/common';
import {
    ChannelService,
    EventBus,
    Logger,
    LogoutEvent,
    PluginCommonModule,
    ScheduledTask,
    SessionService,
    SettingsStoreScopes,
    VendurePlugin,
} from '@vendure/core';
import { assistantAdminApiExtensions } from './api/api-extensions';
import { AssistantAdminResolver } from './api/assistant-admin.resolver';
import { AssistantGuardPlugin } from './api/assistant-guard.apollo-plugin';
import { InternalApprovalsController } from './api/internal-approvals.controller';
import { InternalAssistantSessionsController } from './api/internal-assistant-sessions.controller';
import { AssistantApproval } from './entities/assistant-approval.entity';
import { AssistantSession } from './entities/assistant-session.entity';
import { AssistantMcpController } from './mcp/assistant-mcp.controller';
import { AssistantMcpService } from './mcp/assistant-mcp.service';
import { AssistantSchemaService } from './mcp/assistant-schema.service';
import { AssistantApprovalService } from './services/assistant-approval.service';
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
    entities: [AssistantSession, AssistantApproval],
    providers: [AssistantSessionService, AssistantSchemaService, AssistantApprovalService, AssistantMcpService],
    exports: [AssistantSessionService, AssistantSchemaService, AssistantApprovalService],
    controllers: [InternalAssistantSessionsController, InternalApprovalsController, AssistantMcpController],
    adminApiExtensions: { schema: assistantAdminApiExtensions, resolvers: [AssistantAdminResolver] },
    configuration: config => {
        config.apiOptions.apolloServerPlugins.push(assistantGuard);
        config.schedulerOptions.tasks.push(endExpiredAssistantSessions);
        config.settingsStoreFields = {
            ...config.settingsStoreFields,
            endofszn: [
                ...(config.settingsStoreFields?.endofszn ?? []),
                {
                    name: 'assistantLayout',
                    scope: SettingsStoreScopes.user,
                    validate: value =>
                        value && typeof value === 'object' && JSON.stringify(value).length <= 2000 ? undefined : 'The assistant layout is not valid',
                },
            ],
        };
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class AssistantPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private sessionService: SessionService,
        private channelService: ChannelService,
        private assistants: AssistantSessionService,
        private approvals: AssistantApprovalService,
    ) {}

    onApplicationBootstrap() {
        assistantGuard.init({
            sessionService: this.sessionService,
            channelService: this.channelService,
            assistants: this.assistants,
            approvals: this.approvals,
        });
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
