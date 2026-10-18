import { Body, Controller, ForbiddenException, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { Administrator, Channel, SessionService, TransactionalConnection, User } from '@vendure/core';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { DESIGN_CODE_APPROVAL } from '../approval-policy';
import { matchesInternalKey } from '../internal-key';
import { AssistantApprovalService } from '../services/assistant-approval.service';
import { AssistantSessionService, managesStore } from '../services/assistant-session.service';

@Controller('internal/studio/access')
export class InternalStudioAccessController {
    constructor(
        private sessions: SessionService,
        private assistants: AssistantSessionService,
        private approvals: AssistantApprovalService,
        private connection: TransactionalConnection,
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
        const user = await this.connection.rawConnection.getRepository(User).findOne({ where: { id: assistant.userId }, relations: { roles: { channels: true } } });
        if (!store || !user) {
            throw new UnauthorizedException('This assistant session has ended. Send the message again.');
        }
        const channelPermissions = user.roles.flatMap(role => role.channels.map(channel => ({ id: channel.id, permissions: role.permissions as string[] })));
        if (!managesStore({ channelPermissions }, store)) {
            throw new ForbiddenException("Only the store's owners can change its code, and this person no longer is one");
        }
        const administrator = await this.connection.rawConnection.getRepository(Administrator).findOne({ where: { user: { id: user.id } } });
        const name = administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : user.identifier;
        const check = await this.approvals.checkSubject({
            userId: user.id,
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
            person: { id: String(administrator?.id ?? user.id), name },
            actor: assistant.actor,
            chat: assistant.conversation,
            run: null,
            canEdit: true,
            approval: check.allowed ? null : check.request,
        };
    }
}
