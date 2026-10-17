import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    api,
    Button,
    Input,
    Label,
    MultiSelect,
    Page,
    PageActionBar,
    PageActionBarRight,
    PageBlock,
    PageLayout,
    PageTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    toast,
    useChannel,
} from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';

const storeProfileDocument = graphql(`
    query EndofsznStoreProfile {
        storeProfile {
            id
            name
            address
            storefrontUrl
            formerAddresses {
                address
                redirectsUntil
            }
            currencyCode
            currencyCodes
            pricesIncludeTax
            sellingRegion {
                id
                name
            }
        }
        taxRegions {
            name
            zoneId
        }
    }
`);

const updateStoreProfileDocument = graphql(`
    mutation EndofsznUpdateStoreProfile($input: UpdateStoreProfileInput!) {
        updateStoreProfile(input: $input) {
            id
        }
    }
`);

type Profile = ResultOf<typeof storeProfileDocument>['storeProfile'];

interface Draft {
    name: string;
    address: string;
    currencyCode: string;
    pricesIncludeTax: boolean;
    sellingRegionId: string;
}

function draftOf(profile: Profile): Draft {
    return {
        name: profile.name,
        address: profile.address,
        currencyCode: profile.currencyCode,
        pricesIncludeTax: profile.pricesIncludeTax,
        sellingRegionId: String(profile.sellingRegion.id),
    };
}

function urlFor(profile: Profile, address: string): string {
    const url = new URL(profile.storefrontUrl);
    url.hostname = [address, ...url.hostname.split('.').slice(1)].join('.');
    return url.origin;
}

export function StoreSettingsPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const { data, error, isLoading } = useQuery({
        queryKey: ['endofszn', 'storeProfile', activeChannel?.id],
        queryFn: () => api.query(storeProfileDocument),
    });
    const profile = data?.storeProfile;
    const [draft, setDraft] = useState<Draft>();
    const [confirming, setConfirming] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (profile) setDraft(draftOf(profile));
    }, [profile]);

    if (error) {
        return (
            <Page pageId="endofszn-store">
                <PageTitle>Store</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="store-unavailable">
                        <p className="text-sm text-muted-foreground">
                            Only the store's owners can see and change its details. Select one of your stores to continue.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (isLoading || !profile || !draft) {
        return null;
    }

    const original = draftOf(profile);
    const changed = (Object.keys(draft) as Array<keyof Draft>).filter(key => draft[key] !== original[key]);
    const regionItems = data.taxRegions.map(region => ({ value: String(region.zoneId), label: region.name }));
    if (!regionItems.some(item => item.value === original.sellingRegionId)) {
        regionItems.unshift({ value: original.sellingRegionId, label: `${profile.sellingRegion.name} (choose a country)` });
    }
    const warnings = [
        draft.address !== original.address &&
            `Your storefront moves to ${urlFor(profile, draft.address)}. ${profile.storefrontUrl} sends shoppers there for 90 days, then any store can claim it.`,
        draft.currencyCode !== original.currencyCode &&
            `Prices are copied into ${draft.currencyCode} with the same amounts, so review them. Your ${original.currencyCode} prices are kept, so switching back restores them. Carts in progress are re-priced; placed orders keep their currency.`,
        draft.sellingRegionId !== original.sellingRegionId &&
            "Listings and carts in progress switch to the new region's tax rate. Placed orders keep theirs.",
    ].filter((warning): warning is string => !!warning);

    const save = async () => {
        setConfirming(false);
        setSaving(true);
        try {
            const input = Object.fromEntries(changed.map(key => [key, key === 'address' ? draft.address.trim() : draft[key]]));
            await api.mutate(updateStoreProfileDocument, { input });
            await queryClient.invalidateQueries();
            toast.success('Store details saved');
        } catch (err) {
            toast.error(errorMessage(err, 'The store details could not be saved'));
        } finally {
            setSaving(false);
        }
    };

    const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => (current ? { ...current, [key]: value } : current));

    return (
        <Page pageId="endofszn-store">
            <PageTitle>Store</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    <Button disabled={!changed.length || saving} onClick={() => (warnings.length ? setConfirming(true) : save())}>
                        Save
                    </Button>
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="store-name" title="Name">
                    <div className="flex flex-col gap-2 max-w-md">
                        <Label htmlFor="store-name">Store name</Label>
                        <Input id="store-name" value={draft.name} maxLength={60} onChange={event => set('name', event.target.value)} />
                        <p className="text-sm text-muted-foreground">Shoppers see this name on your storefront.</p>
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="store-address" title="Address">
                    <div className="flex flex-col gap-2 max-w-md">
                        <Label htmlFor="store-address">Store address</Label>
                        <Input
                            id="store-address"
                            value={draft.address}
                            maxLength={40}
                            onChange={event => set('address', event.target.value.toLowerCase())}
                        />
                        <p className="text-sm text-muted-foreground">
                            Your storefront is at{' '}
                            <a className="underline" href={urlFor(profile, draft.address || profile.address)} target="_blank" rel="noreferrer">
                                {urlFor(profile, draft.address || profile.address)}
                            </a>
                            . Use 3 to 40 lowercase letters, numbers and hyphens.
                        </p>
                        {profile.formerAddresses.map(former => (
                            <p key={former.address} className="text-sm text-muted-foreground">
                                {urlFor(profile, former.address)} sends shoppers here until{' '}
                                {new Date(former.redirectsUntil).toLocaleDateString()}.
                            </p>
                        ))}
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="store-pricing" title="Pricing">
                    <div className="flex flex-col gap-6 max-w-md">
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="store-currency">Currency</Label>
                            <Select value={draft.currencyCode} onValueChange={value => set('currencyCode', value)}>
                                <SelectTrigger id="store-currency">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {profile.currencyCodes.map(code => (
                                        <SelectItem key={code} value={code}>
                                            {code}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                            <div className="flex flex-col gap-1">
                                <Label htmlFor="store-prices-include-tax">Prices include tax</Label>
                                <p className="text-sm text-muted-foreground">The amounts stay the same; tax is worked out from them.</p>
                            </div>
                            <Switch
                                id="store-prices-include-tax"
                                checked={draft.pricesIncludeTax}
                                onCheckedChange={value => set('pricesIncludeTax', value)}
                            />
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label>Selling region</Label>
                            <MultiSelect
                                multiple={false}
                                value={draft.sellingRegionId}
                                onChange={value => value && set('sellingRegionId', value)}
                                items={regionItems}
                                placeholder="Choose a country, US state or Canadian province"
                                searchPlaceholder="No region matches"
                            />
                            <p className="text-sm text-muted-foreground">
                                Where you sell from. Listings show this region's tax rate (set rates in Settings &gt; Tax), and shipping starts here.
                            </p>
                        </div>
                    </div>
                </PageBlock>
            </PageLayout>
            <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Save these changes?</AlertDialogTitle>
                        {warnings.map(warning => (
                            <AlertDialogDescription key={warning}>{warning}</AlertDialogDescription>
                        ))}
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={save}>Save</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Page>
    );
}
