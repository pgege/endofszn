import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';
import { StoreInvitation, StoreMemberRole } from './entities/store-invitation.entity';

export class StoreInvitationEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public invitation: StoreInvitation,
        public type: 'sent' | 'revoked' | 'accepted',
        public actorUserId: ID | undefined,
        public email: { storeName: string; inviterName: string; link: string },
    ) {
        super();
    }
}

export class StoreMemberEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public type: 'joined' | 'role-changed' | 'removed',
        public actorUserId: ID | undefined,
        public memberUserId: ID,
        public role: { before: StoreMemberRole | null; after: StoreMemberRole | null },
    ) {
        super();
    }
}
