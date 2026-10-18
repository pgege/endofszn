import { studioActivitySchema } from '@endofszn/studio-contract';
import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { Administrator, Channel, EventBus, RequestContextService, TransactionalConnection } from '@vendure/core';
import { matchesInternalKey } from '../../assistant/internal-key';
import { StudioDesignEvent } from '../studio.events';

@Controller('internal/studio/activity')
export class InternalStudioActivityController {
    constructor(
        private connection: TransactionalConnection,
        private requestContexts: RequestContextService,
        private eventBus: EventBus,
    ) {}

    @Post()
    @HttpCode(200)
    async record(@Headers('x-internal-key') key: string | undefined, @Body() body: unknown) {
        if (!matchesInternalKey(key)) throw new UnauthorizedException('Unknown caller');
        const parsed = studioActivitySchema.safeParse(body);
        if (!parsed.success) throw new BadRequestException(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
        const activity = parsed.data;
        const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { code: activity.store } });
        if (!store) throw new BadRequestException(`There is no store ${activity.store}`);
        const administrator =
            activity.actor.personId && /^\d+$/.test(activity.actor.personId)
                ? await this.connection.rawConnection.getRepository(Administrator).findOne({ where: { id: activity.actor.personId }, relations: { user: true } })
                : null;
        const ctx = await this.requestContexts.create({ apiType: 'admin', channelOrToken: store });
        await this.eventBus.publish(
            new StudioDesignEvent(
                ctx,
                store,
                'version',
                { id: activity.design, name: activity.designName },
                {
                    version: activity.version.number,
                    message: activity.version.message,
                    origin: {
                        source: activity.actor.kind === 'platform' ? 'system' : 'assistant',
                        actorUserId: administrator?.user?.id ?? null,
                        assistant: activity.actor.kind === 'assistant' ? (activity.actor.name === 'Builder' ? 'builder-assistant' : 'merchant-assistant') : null,
                        runId: activity.actor.runId ?? null,
                    },
                },
            ),
        );
        return { recorded: true };
    }
}
