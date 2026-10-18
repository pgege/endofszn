import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { matchesInternalKey } from '../internal-key';
import { AssistantSessionService, isAssistantActor } from '../services/assistant-session.service';

interface AssistantSessionBody {
    session?: unknown;
    actor?: unknown;
    conversation?: unknown;
    store?: unknown;
    runtime?: unknown;
    design?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

@Controller('internal/assistant-sessions')
export class InternalAssistantSessionsController {
    constructor(private assistants: AssistantSessionService) {}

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
            design: text(body.design),
        });
        return { token: issued.token, expiresAt: issued.expiresAt.toISOString(), store: issued.store };
    }
}
