import { Channel, RequestContext, VendureEvent } from '@vendure/core';

/** A change to the store's messaging setup, for the activity log. Personal inbox and preference changes aren't logged. */
export type MessagingAction = 'alert-created' | 'alert-changed' | 'alert-deleted' | 'sender-changed';

export class MessagingEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public store: Channel,
        public action: MessagingAction,
        public subject: { id: string | null; name: string; details: Record<string, unknown> },
    ) {
        super();
    }
}
