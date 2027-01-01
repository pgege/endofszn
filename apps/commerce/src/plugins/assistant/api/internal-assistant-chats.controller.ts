import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import { matchesInternalKey } from '../internal-key';
import { AssistantSessionService } from '../services/assistant-session.service';

const text = (value: unknown) => (typeof value === 'string' && value.length <= 200 ? value : undefined);

/**
 * What happens in a chat outside the browser's own stream, told to the chat's person live (their dashboard's status
 * line and the open chat):
 *
 * - `tasks`: a background task in the chat's computer started or ended (the workspace service);
 * - `turns`: the assistant started a run by itself, after a task's result (the api), so an open chat attaches to it.
 *
 * Only the chat's person hears these, on their own live stream.
 */
@Controller('internal/assistant-chats')
export class InternalAssistantChatsController {
    constructor(
        private assistants: AssistantSessionService,
        private live: LiveEventsService,
    ) {}

    @Post('tasks')
    @HttpCode(200)
    async task(@Headers('x-internal-key') key: string | undefined, @Body() body: { conversation?: unknown; task?: unknown }) {
        if (!matchesInternalKey(key)) throw new UnauthorizedException('Unknown caller');
        const conversation = text(body.conversation);
        const task = body.task && typeof body.task === 'object' ? (body.task as Record<string, unknown>) : undefined;
        if (!conversation || !task || typeof task.number !== 'number' || typeof task.status !== 'string') {
            throw new BadRequestException('conversation and task (number, status) are required');
        }
        return this.tell(conversation, 'assistant.task', {
            conversation,
            task: {
                number: task.number,
                kind: text(task.kind),
                label: text(task.label),
                status: task.status,
                summary: typeof task.summary === 'string' ? task.summary.slice(0, 300) : undefined,
                startedAt: text(task.startedAt),
                finishedAt: text(task.finishedAt),
            },
        });
    }

    @Post('turns')
    @HttpCode(200)
    async turn(@Headers('x-internal-key') key: string | undefined, @Body() body: { conversation?: unknown; runId?: unknown; automatic?: unknown }) {
        if (!matchesInternalKey(key)) throw new UnauthorizedException('Unknown caller');
        const conversation = text(body.conversation);
        const runId = text(body.runId);
        if (!conversation || !runId) throw new BadRequestException('conversation and runId are required');
        return this.tell(conversation, 'assistant.turn', { conversation, run_id: runId, automatic: body.automatic === true });
    }

    private async tell(conversation: string, type: string, data: Record<string, unknown>) {
        const owner = await this.assistants.chatOwner(conversation);
        if (!owner) throw new NotFoundException('No such chat');
        await this.live.publish(`${owner.store.code}:person:${owner.userId}`, type, data);
        return { told: true };
    }
}
