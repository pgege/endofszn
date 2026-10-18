import { Body, Controller, ForbiddenException, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { Administrator, Channel, SessionService, TransactionalConnection } from '@vendure/core';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { DESIGN_CODE_APPROVAL } from '../approval-policy';
import { matchesInternalKey } from '../internal-key';
import { AssistantApprovalService } from '../services/assistant-approval.service';
import { StudioAccessService } from '../../studio/services/studio-access.service';
import { AssistantSessionService } from '../services/assistant-session.service';

@Controller('internal/studio/access')
export class InternalStudioAccessController {
    constructor(
        private sessions: SessionService,
        private assistants: AssistantSessionService,
        private approvals: AssistantApprovalService,
        private connection: TransactionalConnection,
        private studioAccess: StudioAccessService,
    ) {}

    @Post()
    @HttpCode(200)
    async access(@Headers('x-internal-key') key: string | undefined, @Body() body: { token?: unknown }) {
        if (!matchesInternalKey(key)) {
            throw new UnauthorizedException('Unknown caller');
        }
        const token = typeof body.token === 'string' ? body.token : '';
        const session = token ? await this.sessions.getSessionFromToken(token) : undefined;
        const assistant = await this.assistants.assistantOf(session);
        if (!session?.user || !assistant || assistant === 'expired') {
            throw new UnauthorizedException('This assistant session has ended. Send the message again.');
        }
        if (assistant.actor !== 'builder-assistant' || !assistant.design) {
            throw new ForbiddenException("This chat isn't the builder's: open the Storefront studio on a design");
        }
        const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: assistant.channelId } });
        if (!store) {
            throw new UnauthorizedException('This assistant session has ended. Send the message again.');
        }
        if (!(await this.studioAccess.ownerCanEdit(assistant.userId, store))) {
            throw new ForbiddenException("Only the store's owners can change its code, and this person no longer is one");
        }
        const administrator = await this.connection.rawConnection.getRepository(Administrator).findOne({ where: { user: { id: assistant.userId } } });
        const name = administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : 'Someone';
        const check = await this.approvals.checkSubject({
            userId: assistant.userId,
            conversation: assistant.conversation,
            store,
            key: `store:${store.code}/design-code/${assistant.design}`,
            label: `${DESIGN_CODE_APPROVAL.label} in ${storeNameOf(store)}`,
            message: "Let the builder change this design's code for the rest of this chat",
            scopes: DESIGN_CODE_APPROVAL.scopes,
            action: 'studio terminal',
        });
        return {
            store: store.code,
            design: assistant.design,
            person: { id: String(administrator?.id ?? assistant.userId), name },
            actor: assistant.actor,
            chat: assistant.conversation,
            run: null,
            canEdit: true,
            approval: check.allowed ? null : check.request,
        };
    }
}
