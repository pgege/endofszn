import {
    DocumentNode,
    FragmentDefinitionNode,
    Kind,
    OperationDefinitionNode,
    SelectionSetNode,
    ValueNode,
    visit,
} from 'graphql';

export const MAX_DEPTH = 10;
export const MAX_TAKE = 100;
export const MAX_RESPONSE_BYTES = 64 * 1024;
export const RUN_TIMEOUT_MS = 55_000;

const MAX_IMAGES = 4;
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

export function withImages(
    body: unknown,
    files: Array<string | null> = [],
): { body: unknown; images: Array<{ data: string; mimeType: string; named: boolean }> } {
    const images: Array<{ data: string; mimeType: string; named: boolean }> = [];
    const visit = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(visit);
        if (!value || typeof value !== 'object') return value;
        const entries = Object.entries(value as Record<string, unknown>);
        const url = (value as { url?: unknown }).url;
        const match = typeof url === 'string' ? DATA_URL.exec(url) : null;
        if (match && images.length < MAX_IMAGES) {
            images.push({ mimeType: match[1], data: match[2], named: typeof (value as { file?: unknown }).file === 'string' });
            const file = files[images.length - 1];
            return { ...Object.fromEntries(entries.map(([key, item]) => [key, visit(item)])), url: `(image ${images.length} below)`, ...(file ? { file } : {}) };
        }
        if (match) return { ...Object.fromEntries(entries.map(([key, item]) => [key, visit(item)])), url: '(image left out)' };
        return Object.fromEntries(entries.map(([key, item]) => [key, visit(item)]));
    };
    return { body: visit(body), images };
}

export const DENIED_MUTATIONS = new Set([
    'deleteChannel',
    'deleteChannels',
    'deleteRole',
    'deleteRoles',
    'deleteSeller',
    'deleteSellers',
    'deleteAdministrator',
    'deleteAdministrators',
    'login',
    'logout',
    'authenticate',
    'registerCustomerAccount',
    'requestPasswordReset',
    'resetPassword',
    'updateCustomerPassword',
    'requestUpdateCustomerEmailAddress',
    'updateCustomerEmailAddress',
    'updateActiveAdministrator',
    'startStorePayments',
    'createStripeAccountSession',
    'createStripePaymentIntent',
    'recordStorefrontEvents',
]);

export function rootFields(operation: OperationDefinitionNode, fragments: Map<string, FragmentDefinitionNode>): string[] {
    const names: string[] = [];
    const collect = (selectionSet: SelectionSetNode) => {
        for (const selection of selectionSet.selections) {
            if (selection.kind === Kind.FIELD) {
                names.push(selection.name.value);
            } else if (selection.kind === Kind.INLINE_FRAGMENT) {
                collect(selection.selectionSet);
            } else {
                const fragment = fragments.get(selection.name.value);
                if (fragment) collect(fragment.selectionSet);
            }
        }
    };
    collect(operation.selectionSet);
    return names;
}

export function fragmentsOf(document: DocumentNode): Map<string, FragmentDefinitionNode> {
    return new Map(
        document.definitions
            .filter((definition): definition is FragmentDefinitionNode => definition.kind === Kind.FRAGMENT_DEFINITION)
            .map(fragment => [fragment.name.value, fragment]),
    );
}

export function depthOf(selectionSet: SelectionSetNode, fragments: Map<string, FragmentDefinitionNode>, seen = new Set<string>()): number {
    let deepest = 0;
    for (const selection of selectionSet.selections) {
        if (selection.kind === Kind.FIELD) {
            deepest = Math.max(deepest, selection.selectionSet ? 1 + depthOf(selection.selectionSet, fragments, seen) : 1);
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
            deepest = Math.max(deepest, depthOf(selection.selectionSet, fragments, seen));
        } else if (!seen.has(selection.name.value)) {
            const fragment = fragments.get(selection.name.value);
            if (fragment) {
                deepest = Math.max(deepest, depthOf(fragment.selectionSet, fragments, new Set([...seen, selection.name.value])));
            }
        }
    }
    return deepest;
}

export function takeProblems(document: DocumentNode, variables: Record<string, unknown> | undefined): string[] {
    const problems: string[] = [];
    const tooMany = (value: number) => value > MAX_TAKE && problems.push(`take is at most ${MAX_TAKE} (asked for ${value})`);
    const literal = (value: ValueNode) => value.kind === Kind.INT && tooMany(Number(value.value));
    visit(document, {
        Argument: node => {
            if (node.name.value === 'take') literal(node.value);
        },
        ObjectField: node => {
            if (node.name.value === 'take') literal(node.value);
        },
    });
    const scan = (value: unknown): void => {
        if (Array.isArray(value)) {
            value.forEach(scan);
        } else if (value && typeof value === 'object') {
            for (const [key, inner] of Object.entries(value)) {
                if (key === 'take' && typeof inner === 'number') tooMany(inner);
                else scan(inner);
            }
        }
    };
    scan(variables);
    return problems;
}

export function capResponse(text: string): string {
    if (Buffer.byteLength(text) <= MAX_RESPONSE_BYTES) {
        return text;
    }
    const kept = Buffer.from(text).subarray(0, MAX_RESPONSE_BYTES - 200).toString('utf8');
    return `${kept}\n… The response was cut at 64 KB. Ask for fewer fields or a smaller take, or page with skip.`;
}
