import { Channel, ID, RequestContext, VendureEvent } from '@vendure/core';

/** What happened to a storefront design, for the activity log and the dashboard's live updates. */
export type DesignAction =
    | 'created'
    | 'duplicated'
    | 'renamed'
    | 'change-request-opened'
    | 'change-request-closed'
    | 'change-request-reopened'
    | 'saved'
    | 'merged'
    | 'published'
    | 'pushed';

/** Who did a change made outside the Admin API (a push from an agent's computer): the assistant for a person, in a run. */
export interface DesignOrigin {
    source: 'assistant' | 'system';
    actorUserId: ID | null;
    assistant: string | null;
    runId: string | null;
}

export class DesignEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public action: DesignAction,
        public design: { id: string; name: string },
        public details: {
            version?: number | null;
            changeRequest?: number | null;
            title?: string | null;
            previousName?: string | null;
            overrides?: string[];
            commit?: string | null;
            failedChecks?: string[];
            origin?: DesignOrigin;
        } = {},
    ) {
        super();
    }
}

/**
 * A preview build finished for a store (ready or failed). Only a live update (design.updated, so open design pages ask
 * again for their preview); never in the activity log, since nobody changed anything.
 */
export class DesignPreviewBuiltEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
    ) {
        super();
    }
}

/**
 * A background design action (merge, publish, checks) finished, ready or failed. Only a live update (design.updated with
 * the action's id, so the page that started it asks for its result); the merge or publish itself is in the activity log
 * as a DesignEvent, as when it runs in the request.
 */
export class DesignActionFinishedEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public design: string,
        public action: string,
    ) {
        super();
    }
}
