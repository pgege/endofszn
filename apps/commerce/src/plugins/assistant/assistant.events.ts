import { RequestContext, VendureEvent } from '@vendure/core';
import { AssistantApproval } from './entities/assistant-approval.entity';

export class AssistantApprovalEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public approval: AssistantApproval,
        public type: 'decided' | 'revoked',
    ) {
        super();
    }
}
