import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    api,
    Button,
    Input,
    Label,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    toast,
} from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { feeText } from './fee-text';

const platformFeesDocument = graphql(`
    query EndofsznPlatformFees {
        platformFees {
            default {
                enabled
                percentBps
                fixedMinor
            }
            stores {
                storeId
                storeName
                currencyCode
                mode
                percentBps
                fixedMinor
                effective {
                    enabled
                    percentBps
                    fixedMinor
                }
            }
        }
    }
`);

const updateDefaultDocument = graphql(`
    mutation EndofsznUpdatePlatformFeeDefault($input: PlatformFeeTermsInput!) {
        updatePlatformFeeDefault(input: $input) {
            default {
                enabled
            }
        }
    }
`);

const setStoreDocument = graphql(`
    mutation EndofsznSetStorePlatformFee($input: SetStorePlatformFeeInput!) {
        setStorePlatformFee(input: $input) {
            default {
                enabled
            }
        }
    }
`);

type StoreFee = ResultOf<typeof platformFeesDocument>['platformFees']['stores'][number];
type Mode = StoreFee['mode'];

const SHOWN = 100;
const toBps = (percent: string) => Math.round(Number(percent) * 100);

function StoreFeeRow({ store, onSave }: { store: StoreFee; onSave: (input: { mode: Mode; percentBps?: number; fixedMinor?: number }) => void }) {
    const [mode, setMode] = useState<Mode>(store.mode);
    const [percent, setPercent] = useState(String(store.percentBps / 100));
    const [fixed, setFixed] = useState(String(store.fixedMinor));
    useEffect(() => setMode(store.mode), [store.mode]);

    return (
        <TableRow>
            <TableCell>{store.storeName}</TableCell>
            <TableCell>{store.currencyCode}</TableCell>
            <TableCell>
                <Select
                    value={mode}
                    onValueChange={next => {
                        setMode(next as Mode);
                        if (next !== 'CUSTOM') onSave({ mode: next as Mode });
                    }}
                >
                    <SelectTrigger className="w-40">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="DEFAULT">Platform default</SelectItem>
                        <SelectItem value="OFF">No fee</SelectItem>
                        <SelectItem value="CUSTOM">Its own fee</SelectItem>
                    </SelectContent>
                </Select>
            </TableCell>
            <TableCell>
                {mode === 'CUSTOM' ? (
                    <div className="flex items-center gap-2">
                        <Input className="w-20" inputMode="decimal" value={percent} onChange={event => setPercent(event.target.value)} aria-label="Percent" />
                        <span className="text-sm text-muted-foreground">% +</span>
                        <Input className="w-20" inputMode="numeric" value={fixed} onChange={event => setFixed(event.target.value)} aria-label="Fixed amount" />
                        <Button size="sm" onClick={() => onSave({ mode, percentBps: toBps(percent), fixedMinor: Number(fixed) || 0 })}>
                            Save
                        </Button>
                    </div>
                ) : (
                    <span className="text-sm text-muted-foreground">{feeText(store.effective, store.currencyCode)}</span>
                )}
            </TableCell>
        </TableRow>
    );
}

export function PlatformFeesPage() {
    const queryClient = useQueryClient();
    const queryKey = ['endofszn', 'platformFees'];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(platformFeesDocument) });
    const [enabled, setEnabled] = useState(false);
    const [percent, setPercent] = useState('0');
    const [fixed, setFixed] = useState('0');
    const [search, setSearch] = useState('');
    const fees = data?.platformFees;

    useEffect(() => {
        if (!fees) return;
        setEnabled(fees.default.enabled);
        setPercent(String(fees.default.percentBps / 100));
        setFixed(String(fees.default.fixedMinor));
    }, [fees]);

    const run = async (work: () => Promise<unknown>, done: string) => {
        try {
            await work();
            await queryClient.invalidateQueries({ queryKey });
            toast.success(done);
        } catch (err) {
            toast.error(errorMessage(err, 'That did not work. Please try again.'));
        }
    };

    if (error) {
        return (
            <Page pageId="endofszn-platform-fees">
                <PageTitle>Platform fees</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="platform-fees-unavailable">
                        <p className="text-sm text-muted-foreground">Only platform admins can see and change platform fees.</p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!fees) {
        return null;
    }
    const term = search.trim().toLowerCase();
    const matches = fees.stores.filter(store => !term || store.storeName.toLowerCase().includes(term));

    return (
        <Page pageId="endofszn-platform-fees">
            <PageTitle>Platform fees</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="platform-fees-default" title="Default fee">
                    <div className="flex max-w-xl flex-col gap-4">
                        <p className="text-sm text-muted-foreground">
                            EndofSzn's share of each card payment in stores that follow the default. Changes apply to new payments; a refund
                            returns the matching share.
                        </p>
                        <div className="flex items-center gap-3">
                            <Switch id="platform-fee-enabled" checked={enabled} onCheckedChange={setEnabled} />
                            <Label htmlFor="platform-fee-enabled">Take a fee</Label>
                        </div>
                        {enabled && (
                            <div className="flex flex-wrap items-end gap-3">
                                <div className="flex flex-col gap-2">
                                    <Label htmlFor="platform-fee-percent">Percent</Label>
                                    <Input id="platform-fee-percent" className="w-28" inputMode="decimal" value={percent} onChange={event => setPercent(event.target.value)} />
                                </div>
                                <div className="flex flex-col gap-2">
                                    <Label htmlFor="platform-fee-fixed">Fixed amount</Label>
                                    <Input id="platform-fee-fixed" className="w-28" inputMode="numeric" value={fixed} onChange={event => setFixed(event.target.value)} />
                                </div>
                            </div>
                        )}
                        <p className="text-sm text-muted-foreground">
                            The fixed amount is in each store's smallest currency unit: 30 is $0.30 in a USD store.
                        </p>
                        <div>
                            <Button
                                onClick={() =>
                                    run(
                                        () =>
                                            api.mutate(updateDefaultDocument, {
                                                input: { enabled, percentBps: enabled ? toBps(percent) : 0, fixedMinor: enabled ? Number(fixed) || 0 : 0 },
                                            }),
                                        'Default fee saved',
                                    )
                                }
                            >
                                Save
                            </Button>
                        </div>
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="platform-fees-stores" title="Stores">
                    <Input className="mb-4 max-w-sm" placeholder="Search by store name" value={search} onChange={event => setSearch(event.target.value)} />
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Store</TableHead>
                                <TableHead>Currency</TableHead>
                                <TableHead>Setting</TableHead>
                                <TableHead>Fee on new payments</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {matches.slice(0, SHOWN).map(store => (
                                <StoreFeeRow
                                    key={store.storeId}
                                    store={store}
                                    onSave={input => run(() => api.mutate(setStoreDocument, { input: { storeId: store.storeId, ...input } }), `${store.storeName} saved`)}
                                />
                            ))}
                        </TableBody>
                    </Table>
                    {matches.length > SHOWN && (
                        <p className="mt-3 text-sm text-muted-foreground">
                            Showing {SHOWN} of {matches.length} stores. Search to find others.
                        </p>
                    )}
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
