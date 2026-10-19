import { ApprovalActions, type ApprovalReason, type InterruptRendererProps } from '@pgege/kaboo-react';
import { useQuery } from '@tanstack/react-query';
import { api, Badge, useChannel } from '@vendure/dashboard';
import { Kind as GraphQLKind, parse, type ValueNode } from 'graphql';
import { formatValue, humanize, rootFields, runInputOf } from './format';
import { approvalSubjectsDocument } from './operations';

type Kind = 'products' | 'variants' | 'orders' | 'customers' | 'assets';

interface Subject {
    label: string;
    values: Record<string, unknown>;
    currency?: string;
    preview?: string;
}

interface Change {
    field: string;
    current?: string;
    next: string;
}

interface ChangeGroup {
    item: string;
    changes: Change[];
}

type Subjects = Record<Kind, Map<string, Subject>>;

const ID_KEYS: Array<[RegExp, Kind]> = [
    [/^(productVariantIds?|variantIds?)$/, 'variants'],
    [/^productIds?$/, 'products'],
    [/^orderIds?$/, 'orders'],
    [/^customerIds?$/, 'customers'],
    [/^(featuredAssetId|assetIds?)$/, 'assets'],
];

const ITEM_NAMES: Record<Kind, string> = { products: 'Product', variants: 'Variant', orders: 'Order', customers: 'Customer', assets: 'Picture' };

const CHAT_FILE_SAVE = 'saveAssistantFileAsAsset';

function kindOfMutation(field: string): Kind | undefined {
    if (/variant/i.test(field)) return 'variants';
    if (/product/i.test(field)) return 'products';
    if (/order/i.test(field)) return 'orders';
    if (/customer/i.test(field)) return 'customers';
    return undefined;
}

function valueOf(node: ValueNode, variables: Record<string, unknown>): unknown {
    switch (node.kind) {
        case GraphQLKind.VARIABLE:
            return variables[node.name.value];
        case GraphQLKind.INT:
        case GraphQLKind.FLOAT:
            return Number(node.value);
        case GraphQLKind.STRING:
        case GraphQLKind.ENUM:
            return node.value;
        case GraphQLKind.BOOLEAN:
            return node.value;
        case GraphQLKind.NULL:
            return null;
        case GraphQLKind.LIST:
            return node.values.map(item => valueOf(item, variables));
        case GraphQLKind.OBJECT:
            return Object.fromEntries(node.fields.map(item => [item.name.value, valueOf(item.value, variables)]));
    }
}

function argumentsOf(document: string | undefined, variables: Record<string, unknown> = {}): Record<string, unknown> | undefined {
    if (!document) return undefined;
    try {
        const operation = parse(document).definitions.find(definition => definition.kind === GraphQLKind.OPERATION_DEFINITION);
        const fields =
            operation?.kind === GraphQLKind.OPERATION_DEFINITION ? operation.selectionSet.selections.filter(selection => selection.kind === GraphQLKind.FIELD) : [];
        const [field] = fields;
        if (fields.length !== 1 || field?.kind !== GraphQLKind.FIELD) return undefined;
        return Object.fromEntries((field.arguments ?? []).map(argument => [argument.name.value, valueOf(argument.value, variables)]));
    } catch {
        return undefined;
    }
}

function recordsOf(variables: Record<string, unknown> | undefined): Array<Record<string, unknown>> {
    if (!variables) return [];
    const records: Array<Record<string, unknown>> = [];
    const loose: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(variables)) {
        if (Array.isArray(value) && value.length && value.every(item => item && typeof item === 'object')) {
            records.push(...(value as Array<Record<string, unknown>>));
        } else if (value && typeof value === 'object' && !Array.isArray(value)) {
            records.push(value as Record<string, unknown>);
        } else {
            loose[key] = value;
        }
    }
    return Object.keys(loose).length ? [loose, ...records] : records;
}

function idsOf(field: string, records: Array<Record<string, unknown>>): Record<Kind, string[]> {
    const ids: Record<Kind, Set<string>> = { products: new Set(), variants: new Set(), orders: new Set(), customers: new Set(), assets: new Set() };
    const kind = field === CHAT_FILE_SAVE ? undefined : kindOfMutation(field);
    for (const record of records) {
        if (kind && record.id != null) ids[kind].add(String(record.id));
        for (const [key, value] of Object.entries(record)) {
            const idKind = ID_KEYS.find(([pattern]) => pattern.test(key))?.[1];
            if (idKind) (Array.isArray(value) ? value : [value]).forEach(id => id != null && ids[idKind].add(String(id)));
        }
    }
    return { products: [...ids.products], variants: [...ids.variants], orders: [...ids.orders], customers: [...ids.customers], assets: [...ids.assets] };
}

type SubjectsResult = Awaited<ReturnType<typeof loadSubjects>>;

function loadSubjects(ids: Record<Kind, string[]>) {
    return api.query(approvalSubjectsDocument, ids);
}

function subjectsOf(data: SubjectsResult | undefined): Subjects {
    const subjects: Subjects = { products: new Map(), variants: new Map(), orders: new Map(), customers: new Map(), assets: new Map() };
    for (const asset of data?.assets.items ?? []) {
        subjects.assets.set(String(asset.id), { label: asset.name, values: {}, preview: asset.preview });
    }
    for (const product of data?.products.items ?? []) {
        subjects.products.set(String(product.id), { label: product.name, values: { name: product.name, slug: product.slug, enabled: product.enabled } });
    }
    for (const variant of data?.productVariants.items ?? []) {
        subjects.variants.set(String(variant.id), {
            label: variant.name.startsWith(variant.product.name) ? variant.name : `${variant.product.name} – ${variant.name}`,
            values: {
                name: variant.name,
                sku: variant.sku,
                price: variant.price,
                priceWithTax: variant.priceWithTax,
                stockOnHand: variant.stockOnHand,
                enabled: variant.enabled,
            },
            currency: variant.currencyCode,
        });
    }
    for (const order of data?.orders.items ?? []) {
        subjects.orders.set(String(order.id), {
            label: `Order ${order.code}`,
            values: { state: order.state, totalWithTax: order.totalWithTax },
            currency: order.currencyCode,
        });
    }
    for (const customer of data?.customers.items ?? []) {
        subjects.customers.set(String(customer.id), {
            label: `${customer.firstName} ${customer.lastName}`.trim() || customer.emailAddress,
            values: { firstName: customer.firstName, lastName: customer.lastName, emailAddress: customer.emailAddress },
        });
    }
    return subjects;
}

function changeOf(key: string, value: unknown, subject: Subject | undefined, currency: string | undefined): Change {
    const money = subject?.currency ?? currency;
    return {
        field: humanize(key),
        current: subject && key in subject.values ? formatValue(key, subject.values[key], money) : undefined,
        next: formatValue(key, value, money),
    };
}

function picturesOf(field: string, records: Array<Record<string, unknown>>, ids: Record<Kind, string[]>, subjects: Subjects) {
    const fromChat = field === CHAT_FILE_SAVE && records[0]?.id != null ? [{ src: `/api/commerce/assistant-files/${String(records[0].id)}`, alt: 'The picture to add' }] : [];
    const fromStore = ids.assets.flatMap(id => {
        const subject = subjects.assets.get(id);
        return subject?.preview ? [{ src: `${subject.preview}?preset=thumb`, alt: subject.label }] : [];
    });
    return [...fromChat, ...fromStore];
}

function groupsOf(field: string, records: Array<Record<string, unknown>>, subjects: Subjects, currency: string | undefined): ChangeGroup[] {
    const chatFile = field === CHAT_FILE_SAVE;
    const kind = chatFile ? undefined : kindOfMutation(field);
    return records
        .map(record => {
            const subject = kind && record.id != null ? subjects[kind].get(String(record.id)) : undefined;
            const item = chatFile
                ? 'Picture from this chat'
                : (subject?.label ?? (record.id != null ? `${kind ? ITEM_NAMES[kind] : 'Item'} ${String(record.id)}` : ''));
            const changes: Change[] = [];
            for (const [key, value] of Object.entries(record)) {
                if (key === 'id') continue;
                if (key === 'translations' && Array.isArray(value) && value[0] && typeof value[0] === 'object') {
                    for (const [translated, text] of Object.entries(value[0] as Record<string, unknown>)) {
                        if (translated !== 'languageCode' && translated !== 'id') changes.push(changeOf(translated, text, subject, currency));
                    }
                    continue;
                }
                const idKind = ID_KEYS.find(([pattern]) => pattern.test(key))?.[1];
                if (idKind) {
                    const names = (Array.isArray(value) ? value : [value]).map(id => subjects[idKind].get(String(id))?.label ?? String(id));
                    changes.push({ field: humanize(key.replace(/Ids?$/, '')), next: names.join(', ') });
                    continue;
                }
                changes.push(changeOf(key, value, subject, currency));
            }
            return { item, changes };
        })
        .filter(group => group.item || group.changes.length);
}

export function storeNameOf(channel: { code: string; customFields?: unknown } | undefined): string | undefined {
    const name = (channel?.customFields as { storefrontName?: string | null } | undefined)?.storefrontName;
    return name || channel?.code;
}

export function ApprovalCard(props: InterruptRendererProps<ApprovalReason>) {
    const { activeChannel, channels } = useChannel();
    const input = runInputOf(props.reason.tool_input);
    const fields = rootFields(input.document);
    const field = fields[0] ?? '';
    const store = input.store ? channels.find(channel => channel.code === input.store) : activeChannel;
    const storeName = storeNameOf(store) ?? input.store;
    const sameStore = !input.store || input.store === activeChannel?.code;
    const currency = store?.defaultCurrencyCode;
    const records = recordsOf(argumentsOf(input.document, input.variables) ?? input.variables);
    const ids = idsOf(field, records);
    const lookups = Object.values(ids).reduce((sum, list) => sum + list.length, 0);
    const { data } = useQuery({
        queryKey: ['endofszn', 'approvalSubjects', activeChannel?.id, ids],
        enabled: sameStore && lookups > 0,
        queryFn: () => loadSubjects(ids),
        staleTime: 60_000,
    });
    const subjects = subjectsOf(data);
    const groups = groupsOf(field, records, subjects, currency);
    const pictures = picturesOf(field, records, ids, subjects);
    const title = fields.length ? fields.map(humanize).join(', ') : props.reason.message;

    return (
        <div className="my-2 space-y-3 rounded-lg border bg-card p-3 text-sm text-card-foreground">
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                    <p className="font-medium">{title}</p>
                    {input.description && (
                        <p className="text-muted-foreground">
                            <span className="font-medium text-foreground">The assistant says: </span>
                            {input.description}
                        </p>
                    )}
                </div>
                {storeName && (
                    <Badge variant="outline" className="shrink-0">
                        {storeName}
                    </Badge>
                )}
            </div>
            {pictures.length > 0 && (
                <div className="flex gap-2 overflow-x-auto">
                    {pictures.map(picture => (
                        <img key={picture.src} src={picture.src} alt={picture.alt} className="h-28 shrink-0 rounded border bg-muted object-contain" />
                    ))}
                </div>
            )}
            {groups.length > 0 && (
                <ul className="space-y-2">
                    {groups.map((group, index) => (
                        <li key={`${group.item}-${index}`}>
                            {group.item && <p className="font-medium">{group.item}</p>}
                            <ul className="text-muted-foreground">
                                {group.changes.map(change => (
                                    <li key={change.field}>
                                        {change.field}:{' '}
                                        {change.current !== undefined && change.current !== change.next && (
                                            <>
                                                <span>{change.current}</span> <span aria-hidden="true">→</span>
                                                <span className="sr-only">changes to</span>{' '}
                                            </>
                                        )}
                                        <span className="font-medium text-foreground">{change.next}</span>
                                    </li>
                                ))}
                            </ul>
                        </li>
                    ))}
                </ul>
            )}
            {input.document && (
                <details>
                    <summary className="cursor-pointer text-muted-foreground">Show details</summary>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">
                        {input.document.trim()}
                        {input.variables ? `\n\n${JSON.stringify(input.variables, null, 2)}` : ''}
                    </pre>
                </details>
            )}
            <ApprovalActions {...props} />
        </div>
    );
}
