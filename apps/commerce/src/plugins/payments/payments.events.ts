import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export interface FeeTerms {
    enabled: boolean;
    percentBps: number;
    fixedMinor: number;
}

export class StorePaymentsEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public type: 'started' | 'live' | 'action-needed' | 'rejected',
        public actorUserId: ID | undefined,
    ) {
        super();
    }
}

export class PlatformFeeEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel | null,
        public before: FeeTerms,
        public after: FeeTerms,
        public actorUserId: ID | undefined,
    ) {
        super();
    }
}
