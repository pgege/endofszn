import { BadRequestException, Body, Controller, Headers, HttpCode, Param, Post, UnauthorizedException } from '@nestjs/common';
import { matchesInternalKey } from '../internal-key';
import { ApprovalDecisionInput, AssistantApprovalService } from '../services/assistant-approval.service';

interface DecisionBody {
    owner?: unknown;
    conversation?: unknown;
    decision?: unknown;
    scope?: unknown;
    reason?: unknown;
    input?: unknown;
}

const DECISIONS = new Set(['approved', 'denied', 'skipped', 'expired']);
const SCOPES = new Set(['once', 'thread']);

@Controller('internal/approvals')
export class InternalApprovalsController {
    constructor(private approvals: AssistantApprovalService) {}

    @Post(':request/decision')
    @HttpCode(200)
    async decide(@Headers('x-internal-key') key: string | undefined, @Param('request') request: string, @Body() body: DecisionBody) {
        if (!matchesInternalKey(key)) {
            throw new UnauthorizedException('Unknown caller');
        }
        if (
            typeof body.owner !== 'string' ||
            typeof body.conversation !== 'string' ||
            typeof body.decision !== 'string' ||
            !DECISIONS.has(body.decision) ||
            (body.scope != null && (typeof body.scope !== 'string' || !SCOPES.has(body.scope)))
        ) {
            throw new BadRequestException('owner, conversation and a known decision are required');
        }
        const decided = await this.approvals.decide({
            request,
            owner: body.owner,
            conversation: body.conversation,
            decision: body.decision as ApprovalDecisionInput['decision'],
            scope: (body.scope as ApprovalDecisionInput['scope']) ?? undefined,
            reason: typeof body.reason === 'string' ? body.reason : undefined,
            input: body.input && typeof body.input === 'object' ? (body.input as ApprovalDecisionInput['input']) : undefined,
        });
        return { request, status: decided.status, scope: decided.scope };
    }
}
