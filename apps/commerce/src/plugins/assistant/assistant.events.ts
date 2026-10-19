import { ID, RequestContext, VendureEvent } from '@vendure/core';
import { AssistantApproval } from './entities/assistant-approval.entity';
import { AssistantFile, PictureMade } from './entities/assistant-file.entity';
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

export class AssistantPictureEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public type: 'made' | 'edited' | 'added',
        public files: AssistantFile[],
        public made: PictureMade,
        public added?: { assetId: ID; assetName: string; target?: string },
    ) {
        super();
    }
}
