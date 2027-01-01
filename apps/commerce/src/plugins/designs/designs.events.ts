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
 * The workspace changed something the design pages show: a preview build finished (ready or failed), or a draft's
 * checks started or finished. Only a live update (design.updated, so open design pages ask again); never in the
 * activity log, since nobody changed anything.
 */
export class DesignsUpdatedEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public change: 'preview' | 'checks',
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
