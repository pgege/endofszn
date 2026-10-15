import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ForbiddenError, ID, Permission, RequestContext } from '@vendure/core';
import { AssistantApprovalService } from '../services/assistant-approval.service';

@Resolver()
export class AssistantAdminResolver {
    constructor(private approvals: AssistantApprovalService) {}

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
