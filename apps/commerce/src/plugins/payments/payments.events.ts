import { Channel, ID, Order, RequestContext, VendureEvent } from '@vendure/core';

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

/** A card payment was charged but couldn't be placed on its order: the store's team decides to fulfil or refund. */
export class CardPaymentAttentionEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public order: Order,
        public paymentIntentId: string,
        public amount: number,
        public currency: string,
        public reason: string,
    ) {
        super();
    }
}
