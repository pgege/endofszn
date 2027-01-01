import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import { matchesInternalKey } from '../internal-key';
import { AssistantFileService } from '../services/assistant-file.service';
import { AssistantSessionService } from '../services/assistant-session.service';

const text = (value: unknown) => (typeof value === 'string' && value.length <= 200 ? value : undefined);

/**
 * What happens in a chat outside the browser's own stream, told to the chat's person live (their dashboard's status
 * line and the open chat):
 *
 * - `tasks`: a background task in the chat's computer started or ended (the workspace service);
 * - `turns`: the assistant started a run by itself, after a task's result (the api), so an open chat attaches to it.
 *
 * Only the chat's person hears these, on their own live stream. `files` answers the api with the chat's files for a
 * turn (it tells nobody).
 */
@Controller('internal/assistant-chats')
export class InternalAssistantChatsController {
    constructor(
        private assistants: AssistantSessionService,
        private live: LiveEventsService,
        private chatFiles: AssistantFileService,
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

    /**
     * The chat's files for the assistant's turn (the api, as each turn starts): with `message`, first records that the
     * files in it were attached with that message. Every file stays listed, however long the chat; oldest first.
     */
    @Post('files')
    @HttpCode(200)
    async files(@Headers('x-internal-key') key: string | undefined, @Body() body: { conversation?: unknown; message?: unknown }) {
        if (!matchesInternalKey(key)) throw new UnauthorizedException('Unknown caller');
        const conversation = text(body.conversation);
        if (!conversation) throw new BadRequestException('conversation is required');
        const message = body.message && typeof body.message === 'object' ? (body.message as Record<string, unknown>) : undefined;
        const attached =
            message && typeof message.id === 'string' && Array.isArray(message.files)
                ? { id: message.id, text: typeof message.text === 'string' ? message.text : '', files: message.files.filter((id): id is string => typeof id === 'string') }
                : undefined;
        const files = await this.chatFiles.forTurn(conversation, attached);
        return {
            files: files.map(file => ({
                id: String(file.id),
                name: file.name,
                mimeType: file.mimeType,
                size: file.size,
                origin: file.origin,
                attachedAt: file.createdAt.toISOString(),
                messageId: file.messageId,
                messageText: file.messageText,
                assetId: file.assetId == null ? null : String(file.assetId),
            })),
        };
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
