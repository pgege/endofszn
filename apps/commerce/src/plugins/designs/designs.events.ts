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
