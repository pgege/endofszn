import { RequestContext, VendureEvent } from '@vendure/core';
import { AssistantApproval } from './entities/assistant-approval.entity';
import { AssistantFile } from './entities/assistant-file.entity';
import { AssistantSkillUse } from './entities/assistant-skill-use.entity';

export class AssistantApprovalEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public approval: AssistantApproval,
        public type: 'decided' | 'revoked',
    ) {
        super();
    }
}

export class AssistantSkillUsedEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public use: AssistantSkillUse,
    ) {
        super();
    }
}

export class AssistantFileEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public file: AssistantFile,
        public type: 'created',
    ) {
        super();
    }
}
