import { RequestContext, VendureEvent } from '@vendure/core';

/** A web search or a page opened, for the store's activity log. Clicks and scrolls aren't logged one by one. */
export class WebResearchEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public type: 'searched' | 'opened',
        public detail: { query?: string; kind?: string; url?: string; provider: string },
    ) {
        super();
    }
}
