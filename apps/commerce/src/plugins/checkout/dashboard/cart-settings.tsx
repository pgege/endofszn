import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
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

const settingsDocument = graphql(`
    query EndofsznStoreCartSettings {
        storeCartSettings {
            mode
            onAdd
            freeShippingThresholds {
                currencyCode
                amount
            }
            addOnSource
            addOnCollectionId
            addOnProductIds
            addOnMax
            addOnLabel
            wallets
            discountCode
            orderNotes
            trustLine
            emptyCartLinks {
                label
                url
            }
        }
        activeChannel {
            id
            defaultCurrencyCode
        }
        collections(options: { take: 100 }) {
            items {
                id
                name
            }
        }
        products(options: { take: 100 }) {
            items {
                id
                name
            }
        }
    }
`);

const updateDocument = graphql(`
    mutation EndofsznUpdateStoreCartSettings($input: UpdateStoreCartSettingsInput!) {
        updateStoreCartSettings(input: $input) {
            mode
        }
    }
`);

type Settings = ResultOf<typeof settingsDocument>['storeCartSettings'];

interface Draft {
    mode: Settings['mode'];
    onAdd: Settings['onAdd'];
    threshold: string;
    addOnSource: Settings['addOnSource'];
    addOnCollectionId: string;
    addOnProductIds: string[];
    addOnMax: string;
    addOnLabel: string;
    wallets: boolean;
    discountCode: boolean;
    orderNotes: boolean;
    trustLine: string;
    emptyCartLinks: Array<{ label: string; url: string }>;
}

const MODES = [
    { value: 'BOTH', label: 'Drawer, with a link to the cart page' },
    { value: 'DRAWER', label: 'Drawer only' },
    { value: 'PAGE', label: 'Cart page only' },
];
const ADD_BEHAVIOURS = [
    { value: 'OPEN_DRAWER', label: 'Open the cart drawer' },
    { value: 'NOTICE', label: 'Show a short notice' },
    { value: 'NOTHING', label: 'Only update the cart count' },
];
const SOURCES = [
    { value: 'NONE', label: 'No add-ons' },
    { value: 'RELATED', label: "From the collections of what's in the cart" },
    { value: 'COLLECTION', label: 'From one collection' },
    { value: 'CHOSEN', label: 'Products I choose' },
];

function draftOf(settings: Settings, currency: string): Draft {
    const threshold = settings.freeShippingThresholds.find(item => item.currencyCode === currency);
    return {
        mode: settings.mode,
        onAdd: settings.onAdd,
        threshold: threshold ? String(threshold.amount / 100) : '',
        addOnSource: settings.addOnSource,
        addOnCollectionId: settings.addOnCollectionId ?? '',
        addOnProductIds: settings.addOnProductIds.map(String),
        addOnMax: String(settings.addOnMax),
        addOnLabel: settings.addOnLabel,
        wallets: settings.wallets,
        discountCode: settings.discountCode,
        orderNotes: settings.orderNotes,
        trustLine: settings.trustLine ?? '',
        emptyCartLinks: settings.emptyCartLinks.map(link => ({ label: link.label, url: link.url })),
    };
}

function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }) {
    return (
        <div className="flex flex-col gap-2">
            <Label htmlFor={id}>{label}</Label>
            <Select items={Object.fromEntries(options.map(option => [option.value, option.label]))} value={value} onValueChange={next => next && onChange(next)}>
                <SelectTrigger id={id} className="w-full">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map(option => (
                        <SelectItem key={option.value} value={option.value}>
                            {option.label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}

function Toggle({ id, label, checked, onChange, hint }: { id: string; label: string; checked: boolean; onChange: (value: boolean) => void; hint?: string }) {
    return (
        <div className="flex items-start gap-3">
            <Switch id={id} checked={checked} onCheckedChange={onChange} />
            <div className="flex flex-col gap-0.5">
                <Label htmlFor={id}>{label}</Label>
                {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
            </div>
        </div>
    );
}

export function CartSettingsPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = ['endofszn', 'storeCartSettings', activeChannel?.id];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(settingsDocument) });
    const settings = data?.storeCartSettings;
    const currency = data?.activeChannel.defaultCurrencyCode ?? 'USD';
    const [draft, setDraft] = useState<Draft>();
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (settings) setDraft(draftOf(settings, currency));
    }, [settings, currency]);

    if (error) {
        return (
            <Page pageId="endofszn-cart-settings">
                <PageTitle>Cart</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="cart-unavailable">
                        <p className="text-sm text-muted-foreground">Only the store's owners can change its cart. Select one of your stores to continue.</p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!settings || !draft || !data) {
        return null;
    }

    const original = draftOf(settings, currency);
    const changed = JSON.stringify(draft) !== JSON.stringify(original);
    const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => (current ? { ...current, [key]: value } : current));

    const save = async () => {
        const amount = draft.threshold.trim() ? Math.round(Number(draft.threshold) * 100) : null;
        if (amount != null && (!Number.isFinite(amount) || amount < 0)) {
            toast.error('Enter the free-shipping amount as a number, such as 50');
            return;
        }
        setSaving(true);
        try {
            const others = settings.freeShippingThresholds.filter(item => item.currencyCode !== currency).map(item => ({ currencyCode: item.currencyCode, amount: item.amount }));
            await api.mutate(updateDocument, {
                input: {
                    mode: draft.mode,
                    onAdd: draft.onAdd,
                    freeShippingThresholds: amount == null ? others : [...others, { currencyCode: currency as never, amount }],
                    addOnSource: draft.addOnSource,
                    addOnCollectionId: draft.addOnCollectionId || null,
                    addOnProductIds: draft.addOnProductIds,
                    addOnMax: Number(draft.addOnMax),
                    addOnLabel: draft.addOnLabel.trim(),
                    wallets: draft.wallets,
                    discountCode: draft.discountCode,
                    orderNotes: draft.orderNotes,
                    trustLine: draft.trustLine.trim(),
                    emptyCartLinks: draft.emptyCartLinks.filter(link => link.label.trim() || link.url.trim()),
                },
            });
            await queryClient.invalidateQueries({ queryKey });
            toast.success('Cart settings saved');
        } catch (err) {
            toast.error(errorMessage(err, 'The cart settings could not be saved'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Page pageId="endofszn-cart-settings">
            <PageTitle>Cart</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    <Button disabled={!changed || saving} onClick={save}>
                        {saving ? 'Saving…' : 'Save'}
                    </Button>
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="cart-behaviour" title="Opening the cart">
                    <div className="grid max-w-xl gap-5 sm:grid-cols-2">
                        <Choice
                            id="cart-mode"
                            label="The cart button opens"
                            value={draft.mode}
                            options={MODES}
                            onChange={value => {
                                set('mode', value as Draft['mode']);
                                if (value === 'PAGE' && draft.onAdd === 'OPEN_DRAWER') set('onAdd', 'NOTICE');
                            }}
                        />
                        <Choice
                            id="cart-on-add"
                            label="When a shopper adds something"
                            value={draft.onAdd}
                            options={draft.mode === 'PAGE' ? ADD_BEHAVIOURS.filter(option => option.value !== 'OPEN_DRAWER') : ADD_BEHAVIOURS}
                            onChange={value => set('onAdd', value as Draft['onAdd'])}
                        />
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="cart-free-shipping" title="Free shipping" description="Shows “Spend $X more for free shipping”. Match the amount to your free-shipping promotion.">
                    <div className="flex max-w-xs flex-col gap-2">
                        <Label htmlFor="cart-threshold">Free shipping from ({currency})</Label>
                        <Input id="cart-threshold" inputMode="decimal" placeholder="No free-shipping bar" value={draft.threshold} onChange={event => set('threshold', event.target.value)} />
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="cart-add-ons" title="Add-ons" description="A few relevant add-ons convert better than many alternatives. Nothing already in the cart is shown.">
                    <div className="flex max-w-xl flex-col gap-5">
                        <Choice id="cart-add-on-source" label="Suggest" value={draft.addOnSource} options={SOURCES} onChange={value => set('addOnSource', value as Draft['addOnSource'])} />
                        {draft.addOnSource === 'COLLECTION' && (
                            <div className="flex flex-col gap-2">
                                <Label>Collection</Label>
                                <MultiSelect
                                    multiple={false}
                                    value={draft.addOnCollectionId}
                                    onChange={value => set('addOnCollectionId', value)}
                                    items={data.collections.items.map(collection => ({ value: String(collection.id), label: collection.name }))}
                                    placeholder="Choose a collection"
                                    searchPlaceholder="No collection matches"
                                />
                            </div>
                        )}
                        {draft.addOnSource === 'CHOSEN' && (
                            <div className="flex flex-col gap-2">
                                <Label>Products (up to 3)</Label>
                                <MultiSelect
                                    multiple
                                    value={draft.addOnProductIds}
                                    onChange={value => set('addOnProductIds', value.slice(0, 3))}
                                    items={data.products.items.map(product => ({ value: String(product.id), label: product.name }))}
                                    placeholder="Choose products"
                                    searchPlaceholder="No product matches"
                                />
                            </div>
                        )}
                        {draft.addOnSource !== 'NONE' && (
                            <div className="grid gap-5 sm:grid-cols-2">
                                <div className="flex flex-col gap-2">
                                    <Label htmlFor="cart-add-on-label">Heading</Label>
                                    <Input id="cart-add-on-label" maxLength={60} value={draft.addOnLabel} onChange={event => set('addOnLabel', event.target.value)} />
                                </div>
                                <Choice
                                    id="cart-add-on-max"
                                    label="How many"
                                    value={draft.addOnMax}
                                    options={[1, 2, 3].map(count => ({ value: String(count), label: String(count) }))}
                                    onChange={value => set('addOnMax', value)}
                                />
                            </div>
                        )}
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="cart-extras" title="In the cart">
                    <div className="flex max-w-xl flex-col gap-5">
                        <Toggle id="cart-wallets" label="Apple Pay, Google Pay and Link" checked={draft.wallets} onChange={value => set('wallets', value)} hint="Under the checkout button, when the shopper's device has them." />
                        <Toggle id="cart-discount" label="Discount code field" checked={draft.discountCode} onChange={value => set('discountCode', value)} hint="The checkout offers one too, unless it's hidden there." />
                        <Toggle id="cart-notes" label="Order notes" checked={draft.orderNotes} onChange={value => set('orderNotes', value)} />
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="cart-trust">Trust line under the checkout button</Label>
                            <Input id="cart-trust" maxLength={200} placeholder="Free returns within 30 days" value={draft.trustLine} onChange={event => set('trustLine', event.target.value)} />
                        </div>
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="cart-empty" title="Empty cart" description="Shown after “Continue shopping”. Use a page on your store, such as /collections/new, or a full https:// address.">
                    <div className="flex max-w-xl flex-col gap-3">
                        {draft.emptyCartLinks.map((link, index) => (
                            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                                <Input aria-label="Link label" placeholder="New arrivals" maxLength={40} value={link.label} onChange={event => set('emptyCartLinks', draft.emptyCartLinks.map((item, at) => (at === index ? { ...item, label: event.target.value } : item)))} />
                                <Input aria-label="Link address" placeholder="/collections/new" value={link.url} onChange={event => set('emptyCartLinks', draft.emptyCartLinks.map((item, at) => (at === index ? { ...item, url: event.target.value } : item)))} />
                                <Button variant="outline" onClick={() => set('emptyCartLinks', draft.emptyCartLinks.filter((_, at) => at !== index))}>
                                    Remove
                                </Button>
                            </div>
                        ))}
                        {draft.emptyCartLinks.length < 4 && (
                            <div>
                                <Button variant="outline" onClick={() => set('emptyCartLinks', [...draft.emptyCartLinks, { label: '', url: '' }])}>
                                    Add a link
                                </Button>
                            </div>
                        )}
                    </div>
                </PageBlock>
                <PageBlock column="side" blockId="cart-about" title="About the cart">
                    <p className="text-sm text-muted-foreground">
                        Every store uses EndofSzn's cart drawer and cart page, with your store's brand. Store designs place the cart button and choose these options;
                        the cart's workings stay the same everywhere, so they stay fast and accessible.
                    </p>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
