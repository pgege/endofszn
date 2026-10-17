import { ApprovalActions, type ApprovalReason, type InterruptRendererProps } from '@pgege/kaboo-react';
import { useQuery } from '@tanstack/react-query';
import { api, Badge, useChannel } from '@vendure/dashboard';
import { formatValue, humanize, rootFields, runInputOf } from './format';
import { approvalSubjectsDocument, designDraftChangesDocument } from './operations';

type Kind = 'products' | 'variants' | 'orders' | 'customers';

interface Subject {
    label: string;
    values: Record<string, unknown>;
    currency?: string;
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
];

const ITEM_NAMES: Record<Kind, string> = { products: 'Product', variants: 'Variant', orders: 'Order', customers: 'Customer' };

function kindOfMutation(field: string): Kind | undefined {
    if (/variant/i.test(field)) return 'variants';
    if (/product/i.test(field)) return 'products';
    if (/order/i.test(field)) return 'orders';
    if (/customer/i.test(field)) return 'customers';
    return undefined;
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
    const ids: Record<Kind, Set<string>> = { products: new Set(), variants: new Set(), orders: new Set(), customers: new Set() };
    const kind = kindOfMutation(field);
    for (const record of records) {
        if (kind && record.id != null) ids[kind].add(String(record.id));
        for (const [key, value] of Object.entries(record)) {
            const idKind = ID_KEYS.find(([pattern]) => pattern.test(key))?.[1];
            if (idKind) (Array.isArray(value) ? value : [value]).forEach(id => id != null && ids[idKind].add(String(id)));
        }
    }
    return { products: [...ids.products], variants: [...ids.variants], orders: [...ids.orders], customers: [...ids.customers] };
}

type SubjectsResult = Awaited<ReturnType<typeof loadSubjects>>;

function loadSubjects(ids: Record<Kind, string[]>) {
    return api.query(approvalSubjectsDocument, ids);
}

function subjectsOf(data: SubjectsResult | undefined): Subjects {
    const subjects: Subjects = { products: new Map(), variants: new Map(), orders: new Map(), customers: new Map() };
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

function groupsOf(field: string, records: Array<Record<string, unknown>>, subjects: Subjects, currency: string | undefined): ChangeGroup[] {
    const kind = kindOfMutation(field);
    return records
        .map(record => {
            const subject = kind && record.id != null ? subjects[kind].get(String(record.id)) : undefined;
            const item = subject?.label ?? (record.id != null ? `${kind ? ITEM_NAMES[kind] : 'Item'} ${String(record.id)}` : '');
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
    const allRecords = recordsOf(input.variables);
    const draftDocument = field === 'updateStoreDesignDraft' ? allRecords[0]?.document : undefined;
    const records = draftDocument === undefined ? allRecords : allRecords.map(({ document: _document, baseRevisionId: _base, ...rest }) => rest);
    const ids = idsOf(field, records);
    const lookups = Object.values(ids).reduce((sum, list) => sum + list.length, 0);
    const { data } = useQuery({
        queryKey: ['endofszn', 'approvalSubjects', activeChannel?.id, ids],
        enabled: sameStore && lookups > 0,
        queryFn: () => loadSubjects(ids),
        staleTime: 60_000,
    });
    const design = useQuery({
        queryKey: ['endofszn', 'approvalDesignChanges', activeChannel?.id, JSON.stringify(draftDocument ?? null)],
        enabled: sameStore && draftDocument !== undefined,
        queryFn: () => api.query(designDraftChangesDocument, { document: draftDocument }),
        staleTime: 60_000,
    });
    const designCheck = design.data?.storeDesignDraftChanges;
    const groups = groupsOf(field, records, subjectsOf(data), currency);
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
            {designCheck && (
                <div>
                    <p className="font-medium">{designCheck.problems.length ? 'This design would be refused' : 'Changes to the draft'}</p>
                    <ul className="list-disc ps-5 text-muted-foreground">
                        {(designCheck.problems.length ? designCheck.problems : designCheck.changes.length ? designCheck.changes : ['Nothing changes']).map(line => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                </div>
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
