import { MiddlewareConsumer, NestModule, OnApplicationBootstrap } from '@nestjs/common';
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
import cookieSession from 'cookie-session';
import { assistantAdminApiExtensions } from './api/api-extensions';
import { AssistantAdminResolver } from './api/assistant-admin.resolver';
import { AssistantFileResolver } from './api/assistant-file.resolver';
import { AssistantFilesController } from './api/assistant-files.controller';
import { AssistantGuardPlugin } from './api/assistant-guard.apollo-plugin';
import { AssistantUploadsController, LocalUploadParts } from './api/assistant-uploads.controller';
import { InternalApprovalsController } from './api/internal-approvals.controller';
import { InternalAssistantSessionsController } from './api/internal-assistant-sessions.controller';
import { InternalAssistantChatsController } from './api/internal-assistant-chats.controller';
import { InternalSkillUsesController } from './api/internal-skill-uses.controller';
import { AssistantApproval } from './entities/assistant-approval.entity';
import { AssistantFile } from './entities/assistant-file.entity';
import { AssistantSession } from './entities/assistant-session.entity';
import { AssistantSkillUse } from './entities/assistant-skill-use.entity';
import { AssistantMcpController } from './mcp/assistant-mcp.controller';
import { AssistantMcpService } from './mcp/assistant-mcp.service';
import { AssistantSchemaService } from './mcp/assistant-schema.service';
import { AssistantApprovalService } from './services/assistant-approval.service';
import { ASSISTANT_FILES_ROUTE, AssistantFileService } from './services/assistant-file.service';
import { AssistantSessionService } from './services/assistant-session.service';
import { AssistantSkillUseService } from './services/assistant-skill-use.service';
import { ComputerTokenMiddleware } from './api/computer-token.middleware';

const assistantGuard = new AssistantGuardPlugin();

const removeOldSkillUses = new ScheduledTask({
    id: 'endofszn-remove-old-skill-uses',
    description: 'Removes records of recipes the assistants loaded, after a year like the activity log',
    schedule: cron => cron.everyDayAt(3, 45),
    async execute({ injector }) {
        return { removed: await injector.get(AssistantSkillUseService).removeExpired() };
    },
});

const removeAbandonedChatUploads = new ScheduledTask({
    id: 'endofszn-remove-abandoned-chat-uploads',
    description: 'Removes chat file uploads left unfinished for a day (finished files stay as long as their chat)',
    schedule: cron => cron.everyDayAt(4, 15),
    async execute({ injector }) {
        return await injector.get(AssistantFileService).removeAbandoned();
    },
});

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
    entities: [AssistantSession, AssistantApproval, AssistantFile, AssistantSkillUse],
    providers: [
        AssistantSessionService,
        AssistantSchemaService,
        AssistantApprovalService,
        AssistantFileService,
        AssistantSkillUseService,
        AssistantMcpService,
        LocalUploadParts,
    ],
    exports: [AssistantSessionService, AssistantSchemaService, AssistantApprovalService, AssistantFileService, AssistantSkillUseService],
    controllers: [
        InternalAssistantSessionsController,
        InternalAssistantChatsController,
        InternalApprovalsController,
        InternalSkillUsesController,
        AssistantMcpController,
        AssistantFilesController,
        AssistantUploadsController,
    ],
    adminApiExtensions: { schema: assistantAdminApiExtensions, resolvers: [AssistantAdminResolver, AssistantFileResolver] },
    configuration: config => {
        config.apiOptions.apolloServerPlugins.push(assistantGuard);
        config.schedulerOptions.tasks.push(endExpiredAssistantSessions, removeOldSkillUses, removeAbandonedChatUploads);
        const { cookieOptions } = config.authOptions;
        if (cookieOptions && typeof cookieOptions.name === 'object') {
            config.apiOptions.middleware.push({
                route: `${ASSISTANT_FILES_ROUTE}/:id`,
                handler: cookieSession({ ...cookieOptions, name: cookieOptions.name.admin }),
            });
        }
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
export class AssistantPlugin implements OnApplicationBootstrap, NestModule {
    /** Calls from agents' computers carry their command's token; it becomes the person's assistant session here. */
    configure(consumer: MiddlewareConsumer): void {
        consumer.apply(ComputerTokenMiddleware).forRoutes('*path');
    }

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
