import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { Channel, EventBus, RequestContextService, SessionService, TransactionalConnection } from '@vendure/core';
import { matchesInternalKey } from '../../assistant/internal-key';
import { AssistantSessionService } from '../../assistant/services/assistant-session.service';
import { DesignEvent } from '../designs.events';

interface PushActivity {
    store?: unknown;
    actingFor?: unknown;
    run?: unknown;
    design?: unknown;
    action?: unknown;
    changeRequest?: unknown;
    title?: unknown;
    commit?: unknown;
    failed?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/**
 * Design work done outside the Admin API, reported by the workspace service: a push from an agent's computer. It goes
 * in the activity log as the assistant acting for the person, in its run, and to the dashboard as a live update (an open
 * design page shows the new push).
 */
@Controller('internal/designs/activity')
export class InternalDesignActivityController {
    constructor(
        private connection: TransactionalConnection,
        private requestContexts: RequestContextService,
        private sessions: SessionService,
        private assistants: AssistantSessionService,
        private eventBus: EventBus,
    ) {}

    @Post()
    @HttpCode(200)
    async record(@Headers('x-internal-key') key: string | undefined, @Body() body: PushActivity) {
        if (!matchesInternalKey(key)) throw new UnauthorizedException('Unknown caller');
        const code = text(body.store);
        const design = text(body.design);
        if (body.action !== 'pushed' || !code || !design || typeof body.changeRequest !== 'number') throw new BadRequestException('store, design, action pushed and changeRequest are required');
        const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { code } });
        if (!store) throw new BadRequestException(`There is no store ${code}`);
        const actingFor = text(body.actingFor);
        const assistant = actingFor ? await this.assistants.assistantOf(await this.sessions.getSessionFromToken(actingFor)) : null;
        const ctx = await this.requestContexts.create({ apiType: 'admin', channelOrToken: store });
        await this.eventBus.publish(
            new DesignEvent(ctx, store, 'pushed', { id: design, name: text(body.title) ?? 'a design' }, {
                changeRequest: body.changeRequest,
                title: text(body.title),
                commit: text(body.commit),
                failedChecks: Array.isArray(body.failed) ? body.failed.filter((item): item is string => typeof item === 'string') : [],
                origin: {
                    source: assistant && assistant !== 'expired' ? 'assistant' : 'system',
                    actorUserId: assistant && assistant !== 'expired' ? assistant.userId : null,
                    assistant: assistant && assistant !== 'expired' ? assistant.actor : null,
                    runId: text(body.run),
                },
            }),
        );
        return { recorded: true };
    }
}
