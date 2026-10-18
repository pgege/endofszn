import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { EventBus, RequestContextService, SessionService, TransactionalConnection } from '@vendure/core';
import { In, LessThan } from 'typeorm';
import { AssistantSkillUsedEvent } from '../assistant.events';
import { AssistantActor } from '../entities/assistant-session.entity';
import { AssistantSkillUse } from '../entities/assistant-skill-use.entity';
import { AssistantSessionService } from './assistant-session.service';

const RETENTION_DAYS = 365;

export type SkillAudience = 'merchant' | 'shopper' | 'ui-expert' | 'builder';

export const SKILL_AUDIENCES: readonly SkillAudience[] = ['merchant', 'shopper', 'ui-expert', 'builder'];

const ACTOR_AUDIENCES: Record<AssistantActor, SkillAudience[]> = {
    'merchant-assistant': ['merchant', 'ui-expert'],
    'shopper-assistant': ['shopper'],
    'builder-assistant': ['builder', 'ui-expert'],
};

export interface SkillUseInput {
    session: string;
    skill: string;
    title: string;
    audiences: SkillAudience[];
    turnId?: string;
    runId?: string;
}

export async function recipeTitlesByTurn(connection: TransactionalConnection, keys: string[]): Promise<Map<string, string[]>> {
    const titles = new Map<string, string[]>();
    if (!keys.length) return titles;
    const uses = await connection.rawConnection.getRepository(AssistantSkillUse).find({
        where: [{ turnId: In(keys) }, { runId: In(keys) }],
        order: { createdAt: 'ASC' },
    });
    for (const use of uses) {
        for (const key of new Set([use.turnId, use.runId])) {
            if (!key || !keys.includes(key)) continue;
            const list = titles.get(key) ?? [];
            if (!list.includes(use.title)) list.push(use.title);
            titles.set(key, list);
        }
    }
    return titles;
}

@Injectable()
export class AssistantSkillUseService {
    constructor(
        private connection: TransactionalConnection,
        private sessionService: SessionService,
        private assistants: AssistantSessionService,
        private requestContexts: RequestContextService,
        private eventBus: EventBus,
    ) {}

    async record(input: SkillUseInput): Promise<{ actor: AssistantActor }> {
        const assistant = await this.assistants.assistantOf(await this.sessionService.getSessionFromToken(input.session));
        if (!assistant) {
            throw new UnauthorizedException('No assistant session was forwarded. Ask the person to reload the chat.');
        }
        if (assistant === 'expired') {
            throw new UnauthorizedException('The assistant session has expired. Ask the person to send their message again.');
        }
        if (!input.audiences.some(audience => ACTOR_AUDIENCES[assistant.actor]?.includes(audience))) {
            throw new ForbiddenException(`"${input.title}" is a recipe for the ${input.audiences.join(' and ')} assistant.`);
        }
        const use = await this.connection.rawConnection.getRepository(AssistantSkillUse).save(
            new AssistantSkillUse({
                turnId: input.turnId ?? null,
                runId: input.runId ?? null,
                skill: input.skill,
                title: input.title,
                actor: assistant.actor,
                userId: Number(assistant.userId),
                channelId: Number(assistant.channelId),
                conversation: assistant.conversation,
            }),
        );
        await this.eventBus.publish(new AssistantSkillUsedEvent(await this.requestContexts.create({ apiType: 'admin' }), use));
        return { actor: assistant.actor };
    }

    async removeExpired(): Promise<number> {
        const result = await this.connection.rawConnection
            .getRepository(AssistantSkillUse)
            .delete({ createdAt: LessThan(new Date(Date.now() - RETENTION_DAYS * 86_400_000)) });
        return result.affected ?? 0;
    }
}
