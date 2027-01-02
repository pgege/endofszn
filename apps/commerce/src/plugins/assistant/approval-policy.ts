export type ApprovalScope = 'once' | 'thread';

/** kaboo offers `once` on every request it shows, so every kind that asks accepts it. */
export type OfferedScopes = ['once', ...Array<Exclude<ApprovalScope, 'once'>>];

export interface ChangeKind {
    kind: string;
    label: string;
    api: 'admin' | 'shop';
    mutations: Array<string | RegExp>;
    per: 'store' | 'item';
    scopes: OfferedScopes | 'never';
    permission?: string;
}

export const THREAD_APPROVAL_HOURS = 12;

export const APPROVAL_POLICY: ChangeKind[] = [
    {
        kind: 'catalog',
        label: 'catalog changes',
        api: 'admin',
        mutations: [/^(create|update|delete)(Product|ProductVariant|ProductOption|ProductOptionGroup|Collection|Facet|FacetValue)s?$/, 'saveAssistantFileAsAsset', 'importAssetFromUrl'],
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
            'transitionFulfillmentToState',
            'transitionOrderToState',
            'addNoteToOrder',
            'settlePayment',
            'cancelPayment',
            'sendRefundAgain',
            'refundChargedCardPayment',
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
        label: 'checkout, cart and brand settings',
        api: 'admin',
        mutations: ['updateStoreCheckoutSettings', 'updateStoreCartSettings', 'updateStoreBrand'],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'pictures',
        label: 'making and editing pictures in the chat',
        api: 'admin',
        mutations: ['generatePicture', 'editPicture'],
        per: 'store',
        scopes: 'never',
    },
    {
        kind: 'web',
        label: 'browsing the web for research',
        api: 'admin',
        mutations: ['openBrowser', 'browserAct', 'browserLook', 'closeBrowser'],
        per: 'store',
        scopes: 'never',
    },
    {
        kind: 'files',
        label: "keeping files in the chat",
        api: 'admin',
        mutations: ['addAssistantFile'],
        per: 'store',
        scopes: 'never',
    },
    {
        kind: 'alerts',
        label: 'store alerts and the email sender',
        api: 'admin',
        mutations: ['createAlertRule', 'updateAlertRule', 'deleteAlertRule', 'updateEmailSender'],
        per: 'store',
        scopes: ['once'],
    },
    {
        kind: 'notifications',
        label: 'your notifications and notification settings',
        api: 'admin',
        mutations: ['markNotificationsRead', 'archiveNotifications', 'setNotificationPreference', 'setQuietHours'],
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

export function kindOf(api: 'admin' | 'shop', mutation: string): ChangeKind | undefined {
    return APPROVAL_POLICY.find(
        kind => kind.api === api && kind.mutations.some(pattern => (typeof pattern === 'string' ? pattern === mutation : pattern.test(mutation))),
    );
}
