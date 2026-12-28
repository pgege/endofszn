import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { matchesInternalKey } from '../internal-key';
import { Channel, SessionService, TransactionalConnection } from '@vendure/core';
import { AssistantSessionService, isAssistantActor } from '../services/assistant-session.service';

interface AssistantSessionBody {
    session?: unknown;
    actor?: unknown;
    conversation?: unknown;
    store?: unknown;
    runtime?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

@Controller('internal/assistant-sessions')
export class InternalAssistantSessionsController {
    constructor(
        private assistants: AssistantSessionService,
        private sessions: SessionService,
        private connection: TransactionalConnection,
    ) {}

    /** The workspace service: the chat, store and actor behind a live assistant session (404 when it isn't one). */
    @Post('inspect')
    @HttpCode(200)
    async inspect(@Headers('x-internal-key') key: string | undefined, @Body() body: { session?: unknown }) {
        if (!matchesInternalKey(key)) {
            throw new UnauthorizedException('Unknown caller');
        }
        const token = text(body.session);
        if (!token) {
            throw new BadRequestException('session is required');
        }
        const assistant = await this.assistants.assistantOf(await this.sessions.getSessionFromToken(token));
        if (!assistant || assistant === 'expired') {
            throw new NotFoundException('No live assistant session');
        }
        const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: assistant.channelId } });
        return { conversation: assistant.conversation, store: store?.code ?? String(assistant.channelId), actor: assistant.actor, userId: String(assistant.userId) };
    }

    @Post()
    @HttpCode(200)
    async create(@Headers('x-internal-key') key: string | undefined, @Body() body: AssistantSessionBody) {
        if (!matchesInternalKey(key)) {
            throw new UnauthorizedException('Unknown caller');
        }
        const parentToken = text(body.session);
        const conversation = text(body.conversation);
        if (!parentToken || !conversation || !isAssistantActor(body.actor)) {
            throw new BadRequestException('session, actor and conversation are required');
        }
        const issued = await this.assistants.exchange({
            parentToken,
            actor: body.actor,
            conversation,
            store: text(body.store),
            runtime: text(body.runtime),
        });
        return { token: issued.token, expiresAt: issued.expiresAt.toISOString(), store: issued.store };
    }
}
