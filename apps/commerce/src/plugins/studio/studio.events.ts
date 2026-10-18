import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

export type StudioDesignAction =
    | 'created'
    | 'duplicated'
    | 'renamed'
    | 'archived'
    | 'unarchived'
    | 'restored'
    | 'saved'
    | 'version'
    | 'content-saved'
    | 'content-published'
    | 'deployed'
    | 'set-live'
    | 'rolled-back';

export interface StudioOrigin {
    source: 'assistant' | 'system';
    actorUserId: ID | null;
    assistant: string | null;
    runId: string | null;
}

export class StudioDesignEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public action: StudioDesignAction,
        public design: { id: string; name: string },
        public details: { version?: number | null; files?: string[]; message?: string | null; previousName?: string; revision?: number; deployment?: string | null; origin?: StudioOrigin } = {},
    ) {
        super();
    }
}
