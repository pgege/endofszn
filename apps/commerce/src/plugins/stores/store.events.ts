import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export type StoreEventType = 'created' | 'updated';

export type StoreChanges = Record<string, { before: unknown; after: unknown }>;

export class StoreEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public type: StoreEventType,
        public actorUserId: ID,
        public changes: StoreChanges = {},
    ) {
        super();
    }
}

export class StoreTaxEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public region: { code: string; name: string },
        public before: number | null,
        public after: number | null,
        public actorUserId: ID | undefined,
    ) {
        super();
    }
}
