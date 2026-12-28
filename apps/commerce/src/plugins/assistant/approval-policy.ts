export type ApprovalScope = 'once' | 'thread';

/** kaboo offers `once` on every request it shows, so every kind that asks accepts it. */
export type OfferedScopes = ['once', ...Array<Exclude<ApprovalScope, 'once'>>];

export interface ChangeKind {
    kind: string;
    label: string;
    api: 'admin' | 'shop';
    mutations: Array<string | RegExp>;
    per: 'store' | 'item' | 'design';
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
        label: 'checkout, cart and brand settings',
        api: 'admin',
        mutations: ['updateStoreCheckoutSettings', 'updateStoreCartSettings', 'updateStoreBrand'],
        per: 'store',
        scopes: ['once', 'thread'],
    },
    {
        kind: 'design',
        label: 'changes to storefront designs',
        api: 'admin',
        mutations: [
            'createStudioDesign',
            'duplicateStudioDesign',
            'renameStudioDesign',
            'archiveStudioDesign',
            'unarchiveStudioDesign',
            'restoreStudioDesignVersion',
            'formatStudioDesignFile',
            'warmStudioDesign',
            'runStudioDesignCheck',
        ],
        per: 'store',
        scopes: ['once', 'thread'],
        permission: 'ManageStore',
    },
    {
        kind: 'design-code',
        label: "editing this design's code",
        api: 'admin',
        mutations: ['runStudioCommand', 'saveStudioDesignFiles', 'editStudioText', 'editStudioImage'],
        per: 'design',
        scopes: ['once', 'thread'],
        permission: 'ManageStore',
    },
    {
        kind: 'design-publish',
        label: 'publishing the storefront design',
        api: 'admin',
        mutations: [
            'deployStudioDesign',
            'setLiveStudioDeployment',
            'rollBackStudioDeployment',
        ],
        per: 'store',
        scopes: ['once'],
        permission: 'ManageStore',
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
        label: "working with the chat's files",
        api: 'admin',
        mutations: ['runFilesCommand', 'addAssistantFile'],
        per: 'store',
        scopes: 'never',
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

const READ_ONLY_PROGRAMS = new Set(['cat', 'ls', 'head', 'tail', 'wc', 'rg', 'grep', 'find', 'pwd']);
// `open` (with or without --screenshot) only looks at the preview; kaboo-studio 0.2.6 replaced `screenshot` with it.
// `screenshot` stays: it can't change anything, and running it lets the engine's reply point the agent at `open`
// instead of asking the person about a command that only errors.
const READ_ONLY_STUDIO = new Set(['status', 'diff', 'versions', 'help', 'check', 'bg-status', 'open', 'screenshot', 'inspect', 'audit', 'compare']);
const SHELL_SYNTAX = /[;&|<>()$`\\\n\r]/;
const WRITING_FLAGS: Record<string, RegExp> = {
    find: /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/,
    rg: /^--(pre|pre-glob|hostname-bin)(=|$)/,
    tail: /^(-[^-]*[fF]|--follow)/,
};

/**
 * A studio command that only reads: one program from a fixed list, with no
 * pipes, redirects, substitutions or chaining, and none of the flags that run
 * programs, write files or never return. Such a command changes nothing, so
 * it runs without asking.
 */
export function isReadOnlyCommand(command: string | null): boolean {
    const text = command?.trim() ?? '';
    if (!text || text.length > 2000 || SHELL_SYNTAX.test(text)) return false;
    const [program, ...args] = text.split(/\s+/);
    if (program === 'studio') return args.length > 0 && READ_ONLY_STUDIO.has(args[0]);
    if (!READ_ONLY_PROGRAMS.has(program)) return false;
    const writing = WRITING_FLAGS[program];
    return !writing || !args.some(arg => writing.test(arg.replace(/['"]/g, '')));
}

export function kindOf(api: 'admin' | 'shop', mutation: string): ChangeKind | undefined {
    return APPROVAL_POLICY.find(
        kind => kind.api === api && kind.mutations.some(pattern => (typeof pattern === 'string' ? pattern === mutation : pattern.test(mutation))),
    );
}
