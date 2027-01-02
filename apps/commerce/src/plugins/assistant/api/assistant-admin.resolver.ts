import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ForbiddenError, ID, idsAreEqual, Permission, RequestContext } from '@vendure/core';
import { AssistantApprovalService } from '../services/assistant-approval.service';
import { AssistantSessionService } from '../services/assistant-session.service';

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

@Resolver()
export class AssistantAdminResolver {
    constructor(
        private approvals: AssistantApprovalService,
        private assistants: AssistantSessionService,
    ) {}

    /** What runs in the background of one of the person's chats, from the workspace service that runs it. */
    @Query()
    @Allow(Permission.Authenticated)
    async assistantTasks(@Ctx() ctx: RequestContext, @Args() args: { conversation: string }) {
        const owner = ctx.activeUserId ? await this.assistants.chatOwner(args.conversation) : null;
        if (!owner) {
            return [];
        }
        if (!idsAreEqual(owner.userId, ctx.activeUserId) || !idsAreEqual(owner.store.id, ctx.channelId)) {
            throw new ForbiddenError();
        }
        const chat = `${owner.store.code}:${args.conversation}`;
        const response = await fetch(`${WORKSPACE_URL()}/internal/workspace/tasks?chat=${encodeURIComponent(chat)}&running=1`, {
            headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) {
            throw new Error(`The workspace answered ${response.status}`);
        }
        const { tasks } = (await response.json()) as { tasks: Array<{ number: number; kind: string; label: string; startedAt: string }> };
        return tasks.map(task => ({ ...task, startedAt: new Date(task.startedAt) })).sort((a, b) => a.number - b.number);
    }

    /** Stop all, in a chat's task list: the workspace ends every task of the chat, and no result of them starts a turn. */
    @Mutation()
    @Allow(Permission.Authenticated)
    async stopAssistantTasks(@Ctx() ctx: RequestContext, @Args() args: { conversation: string }): Promise<number[]> {
        const owner = ctx.activeUserId ? await this.assistants.chatOwner(args.conversation) : null;
        if (!owner) {
            return [];
        }
        if (!idsAreEqual(owner.userId, ctx.activeUserId) || !idsAreEqual(owner.store.id, ctx.channelId)) {
            throw new ForbiddenError();
        }
        const chat = `${owner.store.code}:${args.conversation}`;
        const response = await fetch(`${WORKSPACE_URL()}/internal/workspace/chats/${encodeURIComponent(chat)}/stop`, {
            method: 'POST',
            headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
            throw new Error(`The workspace answered ${response.status}`);
        }
        return ((await response.json()) as { stopped: number[] }).stopped;
    }

    @Query()
    @Allow(Permission.Authenticated)
    async assistantApprovals(@Ctx() ctx: RequestContext, @Args() args: { conversation: string }) {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }
        const live = await this.approvals.liveApprovals(ctx.activeUserId, args.conversation);
        return live.map(approval => ({ id: approval.id, label: approval.subjectLabel, expiresAt: approval.expiresAt }));
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    revokeAssistantApproval(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<boolean> {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }
        return this.approvals.revoke(ctx.activeUserId, args.id);
    }
}
