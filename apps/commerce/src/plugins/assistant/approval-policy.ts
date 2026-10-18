export type ApprovalScope = 'once' | 'thread';

export interface ChangeKind {
    kind: string;
    label: string;
    api: 'admin' | 'shop';
    mutations: Array<string | RegExp>;
    per: 'store' | 'item';
    scopes: ApprovalScope[] | 'never';
}

export const THREAD_APPROVAL_HOURS = 12;

export const APPROVAL_POLICY: ChangeKind[] = [
    {
        kind: 'catalog',
        label: 'catalog changes',
        api: 'admin',
        mutations: [/^(create|update|delete)(Product|ProductVariant|ProductOption|ProductOptionGroup|Collection|Facet|FacetValue)s?$/, 'saveAssistantFileAsAsset'],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'orders',
        label: 'changes to order',
        api: 'admin',
        mutations: [
            'refundOrder',
            'cancelOrder',
            'modifyOrder',
            'addFulfillmentToOrder',
            'transitionOrderToState',
            'addNoteToOrder',
            'settlePayment',
            'cancelPayment',
        ],
        per: 'item',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'team',
        label: 'team changes',
        api: 'admin',
        mutations: ['inviteStoreMember', 'revokeStoreInvitation', 'updateStoreMemberRole', 'removeStoreMember'],
        per: 'store',
        scopes: ['once'],
    },
    {
        kind: 'store',
        label: 'store detail changes',
        api: 'admin',
        mutations: ['updateStoreProfile'],
        per: 'store',
        scopes: ['once'],
    },
    {
        kind: 'tax',
        label: 'tax rate changes',
        api: 'admin',
        mutations: ['setStoreTaxRate', 'removeStoreTaxRate'],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'storefront',
        label: 'checkout and cart settings',
        api: 'admin',
        mutations: ['updateStoreCheckoutSettings', 'updateStoreCartSettings'],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'design',
        label: 'design draft changes',
        api: 'admin',
        mutations: [
            'updateStoreDesignDraft',
            'createDesignPreviewLink',
            'importDesignImage',
            'runStoreDesignReview',
            'createStudioDesign',
            'duplicateStudioDesign',
            'renameStudioDesign',
            'archiveStudioDesign',
            'unarchiveStudioDesign',
            'restoreStudioDesignVersion',
            'saveStoreDesignFiles',
            'formatStoreDesignFile',
            'warmStudioDesign',
            'runStudioDesignCheck',
        ],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'design-publish',
        label: 'publishing the storefront design',
        api: 'admin',
        mutations: [
            'publishStoreDesign',
            'scheduleStoreDesign',
            'revertStoreDesign',
            'startStoreDesignExperiment',
            'stopStoreDesignExperiment',
            'deployStudioDesign',
            'setLiveStudioDeployment',
            'rollBackStudioDeployment',
            'publishStudioDesignContent',
        ],
        per: 'store',
        scopes: ['once'],
    },
    {
        kind: 'design-content',
        label: "changes to a design's words and pictures",
        api: 'admin',
        mutations: ['updateStudioDesignContent'],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'cart',
        label: 'cart changes',
        api: 'shop',
        mutations: ['addItemToOrder', 'adjustOrderLine', 'removeOrderLine'],
        per: 'store',
        scopes: 'never',
    },
];

export const BUILDER_MUTATIONS = new Set([
    'saveAssistantFileAsAsset',
    'importDesignImage',
    'updateStudioDesignContent',
    'publishStudioDesignContent',
    'deployStudioDesign',
    'setLiveStudioDeployment',
    'rollBackStudioDeployment',
]);

export const DESIGN_CODE_APPROVAL = { label: "editing this design's code", scopes: ['thread'] as ApprovalScope[] };

export function kindOf(api: 'admin' | 'shop', mutation: string): ChangeKind | undefined {
    return APPROVAL_POLICY.find(
        kind => kind.api === api && kind.mutations.some(pattern => (typeof pattern === 'string' ? pattern === mutation : pattern.test(mutation))),
    );
}
