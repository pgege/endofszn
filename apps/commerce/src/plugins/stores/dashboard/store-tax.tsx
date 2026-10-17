import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
    api,
    Button,
    Input,
    Label,
    MultiSelect,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    toast,
    useChannel,
} from '@vendure/dashboard';
import { FormEvent, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';

const storeTaxDocument = graphql(`
    query EndofsznStoreTax {
        storeTax {
            homeRegion {
                code
                name
            }
            homeRate
            pricesIncludeTax
            rates {
                region {
                    code
                    name
                }
                percentage
            }
        }
        taxRegions {
            code
            name
        }
    }
`);

const setRateDocument = graphql(`
    mutation EndofsznSetStoreTaxRate($regionCode: String!, $percentage: Float!) {
        setStoreTaxRate(regionCode: $regionCode, percentage: $percentage) {
            homeRate
        }
    }
`);

const removeRateDocument = graphql(`
    mutation EndofsznRemoveStoreTaxRate($regionCode: String!) {
        removeStoreTaxRate(regionCode: $regionCode) {
            homeRate
        }
    }
`);

type Rate = ResultOf<typeof storeTaxDocument>['storeTax']['rates'][number];

function RateRow({ rate, busy, onSave, onRemove }: { rate: Rate; busy: boolean; onSave: (value: number) => void; onRemove: () => void }) {
    const [value, setValue] = useState(String(rate.percentage));
    const changed = Number(value) !== rate.percentage;
    return (
        <TableRow>
            <TableCell>{rate.region.name}</TableCell>
            <TableCell>
                <div className="flex items-center gap-2">
                    <Input className="w-24" inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} aria-label={`Rate for ${rate.region.name}`} />
                    <span className="text-sm text-muted-foreground">%</span>
                    {changed && (
                        <Button size="sm" disabled={busy || value.trim() === ''} onClick={() => onSave(Number(value))}>
                            Save
                        </Button>
                    )}
                </div>
            </TableCell>
            <TableCell className="text-right">
                <Button variant="ghost" size="sm" disabled={busy} onClick={onRemove}>
                    Remove
                </Button>
            </TableCell>
        </TableRow>
    );
}

export function StoreTaxPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = ['endofszn', 'storeTax', activeChannel?.id];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(storeTaxDocument) });
    const [regionCode, setRegionCode] = useState('');
    const [percentage, setPercentage] = useState('');
    const [busy, setBusy] = useState(false);

    const run = async (work: () => Promise<unknown>, done: string) => {
        setBusy(true);
        try {
            await work();
            await queryClient.invalidateQueries({ queryKey });
            toast.success(done);
            return true;
        } catch (err) {
            toast.error(errorMessage(err, 'That did not work. Please try again.'));
            return false;
        } finally {
            setBusy(false);
        }
    };

    if (error) {
        return (
            <Page pageId="endofszn-tax">
                <PageTitle>Tax</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="tax-unavailable">
                        <p className="text-sm text-muted-foreground">
                            Only the store's owners can see and change its tax rates. Select one of your stores to continue.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!data) {
        return null;
    }
    const tax = data.storeTax;
    const taken = new Set(tax.rates.map(rate => rate.region.code));
    const choices = data.taxRegions.filter(region => !taken.has(region.code)).map(region => ({ value: region.code, label: region.name }));
    const chosen = data.taxRegions.find(region => region.code === regionCode);

    const add = async (event: FormEvent) => {
        event.preventDefault();
        if (!chosen) return;
        const added = await run(
            () => api.mutate(setRateDocument, { regionCode: chosen.code, percentage: Number(percentage) }),
            `Tax rate for ${chosen.name} set to ${Number(percentage)}%`,
        );
        if (added) {
            setRegionCode('');
            setPercentage('');
        }
    };

    return (
        <Page pageId="endofszn-tax">
            <PageTitle>Tax</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="tax-home" title="Where you sell from">
                    <div className="flex max-w-xl flex-col gap-2 text-sm text-muted-foreground">
                        {tax.homeRegion ? (
                            <p>
                                You sell from {tax.homeRegion.name}. Listings and carts without an address show {tax.homeRate}% tax
                                {tax.pricesIncludeTax ? ', included in your prices' : ''}.
                            </p>
                        ) : (
                            <p>Choose the country, US state or Canadian province you sell from.</p>
                        )}
                        <p>
                            <Link to="/store" className="underline">
                                Change it in Settings &gt; Store
                            </Link>
                        </p>
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="tax-rates" title="Rates">
                    {tax.rates.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            You haven't set any tax rates, so shoppers pay no tax. Add the rates you need to collect below.
                        </p>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Region</TableHead>
                                    <TableHead>Rate</TableHead>
                                    <TableHead />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {tax.rates.map(rate => (
                                    <RateRow
                                        key={rate.region.code}
                                        rate={rate}
                                        busy={busy}
                                        onSave={value =>
                                            run(
                                                () => api.mutate(setRateDocument, { regionCode: rate.region.code, percentage: value }),
                                                `Tax rate for ${rate.region.name} set to ${value}%`,
                                            )
                                        }
                                        onRemove={() =>
                                            run(() => api.mutate(removeRateDocument, { regionCode: rate.region.code }), `Tax rate for ${rate.region.name} removed`)
                                        }
                                    />
                                ))}
                            </TableBody>
                        </Table>
                    )}
                    <p className="mt-3 text-sm text-muted-foreground">
                        At checkout a shopper pays their state or province's rate when you have one, otherwise their country's. Where you have no
                        rate, there's no tax. Shipping isn't taxed. Carts in progress and listings update when you change a rate.
                    </p>
                </PageBlock>
                <PageBlock column="main" blockId="tax-add" title="Add a rate">
                    <form onSubmit={add} className="flex flex-wrap items-end gap-3">
                        <div className="flex min-w-72 grow flex-col gap-2 max-w-sm">
                            <Label>Region</Label>
                            <MultiSelect
                                multiple={false}
                                value={regionCode}
                                onChange={setRegionCode}
                                items={choices}
                                placeholder="Country, US state or Canadian province"
                                searchPlaceholder="No region matches"
                            />
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="tax-percentage">Rate (%)</Label>
                            <Input
                                id="tax-percentage"
                                className="w-28"
                                inputMode="decimal"
                                value={percentage}
                                required
                                onChange={event => setPercentage(event.target.value)}
                            />
                        </div>
                        <Button type="submit" disabled={busy || !chosen || percentage.trim() === ''}>
                            Add rate
                        </Button>
                    </form>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
