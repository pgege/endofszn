import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export type StoreEventType = 'created' | 'updated';

export class StoreEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public type: StoreEventType,
        public actorUserId: ID,
        public changes: Record<string, { before: unknown; after: unknown }> = {},
    ) {
        super();
    }
}
