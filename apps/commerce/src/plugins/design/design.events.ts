import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';
import type { StoreDesignReview } from './entities/store-design-review.entity';

export class StoreDesignReviewEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public review: StoreDesignReview,
        public recipients: string[],
        public storeName: string,
    ) {
        super();
    }
}

export type StoreDesignAction = 'draft' | 'published' | 'scheduled' | 'unscheduled' | 'reverted' | 'test-started' | 'test-stopped';

export class StoreDesignEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public action: StoreDesignAction,
        public revision: { id: ID; number: number },
        public changes: string[],
        public actorUserId: ID | undefined,
        public details: { previousNumber?: number | null; scheduledAt?: Date | null; bySchedule?: boolean; outcome?: string } = {},
    ) {
        super();
    }
}
