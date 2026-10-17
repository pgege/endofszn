import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export type StoreDesignAction = 'draft' | 'published' | 'scheduled' | 'unscheduled' | 'reverted';

export class StoreDesignEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public action: StoreDesignAction,
        public revision: { id: ID; number: number },
        public changes: string[],
        public actorUserId: ID | undefined,
        public details: { previousNumber?: number | null; scheduledAt?: Date | null; bySchedule?: boolean } = {},
    ) {
        super();
    }
}
