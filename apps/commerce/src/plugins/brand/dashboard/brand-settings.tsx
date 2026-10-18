import { graphql, ResultOf } from '@/gql';
import { FONT_NAMES, FONT_STACKS, readableOn } from '@endofszn/store-brand';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    api,
    AssetPickerDialog,
    Button,
    Input,
    Label,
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
    toast,
    useChannel,
} from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { storeNameOf } from '../../assistant/dashboard/approval-card';
import { errorMessage } from '../../tenancy/dashboard/error-message';

const brandDocument = graphql(`
    query EndofsznStoreBrand {
        storeBrand {
            logo {
                id
                name
                preview
            }
            primary
            accent
            headingFont
            bodyFont
            radius
        }
    }
`);

const updateDocument = graphql(`
    mutation EndofsznUpdateStoreBrand($input: UpdateStoreBrandInput!) {
        updateStoreBrand(input: $input) {
            primary
        }
    }
`);

const brandKitDocument = graphql(`
    query EndofsznBrandKit($url: String!) {
        brandKitFromWebsite(url: $url) {
            url
            name
            colors
            suggestedHeadingFont
            suggestedBodyFont
            logo
        }
    }
`);

const importDocument = graphql(`
    mutation EndofsznImportAsset($url: String!, $name: String) {
        importAssetFromUrl(url: $url, name: $name) {
            id
            name
            preview
        }
    }
`);

type Stored = ResultOf<typeof brandDocument>['storeBrand'];
type Kit = ResultOf<typeof brandKitDocument>['brandKitFromWebsite'];
type Logo = { id: string; name: string; preview: string };

interface Draft {
    logo: Logo | null;
    primary: string;
    accent: string;
    headingFont: string;
    bodyFont: string;
    radius: string;
}

const STANDARD = 'standard';
const FIELDS = ['primary', 'accent', 'headingFont', 'bodyFont', 'radius'] as const;
const FONTS = [{ value: STANDARD, label: 'Standard' }, ...FONT_NAMES.map(name => ({ value: name, label: name }))];
const RADII = [{ value: STANDARD, label: 'Standard' }, ...['0px', '4px', '8px', '12px', '16px', '24px'].map(value => ({ value, label: value }))];

function draftOf(stored: Stored): Draft {
    return {
        logo: stored.logo ? { id: String(stored.logo.id), name: stored.logo.name, preview: stored.logo.preview } : null,
        primary: stored.primary ?? '',
        accent: stored.accent ?? '',
        headingFont: stored.headingFont ?? '',
        bodyFont: stored.bodyFont ?? '',
        radius: stored.radius ?? '',
    };
}

function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }) {
    return (
        <div className="flex flex-col gap-2">
            <Label htmlFor={id}>{label}</Label>
            <Select items={Object.fromEntries(options.map(option => [option.value, option.label]))} value={value || STANDARD} onValueChange={next => next && onChange(next === STANDARD ? '' : next)}>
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

function Colour({ id, label, value, onChange, hint }: { id: string; label: string; value: string; onChange: (value: string) => void; hint: string }) {
    return (
        <div className="flex flex-col gap-2">
            <Label htmlFor={id}>{label}</Label>
            <div className="flex items-center gap-2">
                <input
                    type="color"
                    aria-label={`Pick the ${label.toLowerCase()}`}
                    value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
                    onChange={event => onChange(event.target.value.toUpperCase())}
                    className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-1"
                />
                <Input id={id} value={value} placeholder="Standard" className="font-mono" onChange={event => onChange(event.target.value.trim())} />
                {value && (
                    <Button variant="ghost" size="sm" onClick={() => onChange('')}>
                        Clear
                    </Button>
                )}
            </div>
            <p className="text-sm text-muted-foreground">{hint}</p>
        </div>
    );
}

function Sample({ draft, storeName }: { draft: Draft; storeName: string }) {
    const primary = /^#[0-9a-f]{6}$/i.test(draft.primary) ? draft.primary : undefined;
    const font = (name: string) => (name in FONT_STACKS ? FONT_STACKS[name as keyof typeof FONT_STACKS] : undefined);
    return (
        <div className="space-y-3 rounded-lg border bg-background p-4" style={{ fontFamily: font(draft.bodyFont) }}>
            {draft.logo ? <img src={`${draft.logo.preview}?preset=small`} alt="" className="h-8 w-auto max-w-40 object-contain" /> : <p className="font-semibold">{storeName}</p>}
            <p className="text-lg font-semibold" style={{ fontFamily: font(draft.headingFont) }}>
                New this week
            </p>
            <p className="text-sm text-muted-foreground">How the checkout, emails and the standard storefront look.</p>
            <span
                className="inline-flex h-9 items-center bg-primary px-4 text-sm font-medium text-primary-foreground"
                style={{ background: primary, color: primary ? readableOn(primary) : undefined, borderRadius: draft.radius || undefined }}
            >
                Pay now
            </span>
        </div>
    );
}

function FromWebsite({ onUse }: { onUse: (kit: Kit, logo: Logo | null) => void }) {
    const [url, setUrl] = useState('');
    const [kit, setKit] = useState<Kit | null>(null);
    const [busy, setBusy] = useState(false);

    const read = async () => {
        setBusy(true);
        try {
            setKit((await api.query(brandKitDocument, { url: /^https?:\/\//i.test(url) ? url : `https://${url}` })).brandKitFromWebsite);
        } catch (err) {
            toast.error(errorMessage(err, "The website couldn't be read"));
        } finally {
            setBusy(false);
        }
    };

    const use = async () => {
        if (!kit) return;
        setBusy(true);
        try {
            const logo = kit.logo ? (await api.mutate(importDocument, { url: kit.logo, name: `${kit.name ?? 'Store'} logo` })).importAssetFromUrl : null;
            onUse(kit, logo ? { id: String(logo.id), name: logo.name, preview: logo.preview } : null);
        } catch (err) {
            onUse(kit, null);
            toast.error(errorMessage(err, "The logo couldn't be added; the colours and fonts are in"));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-3">
            <div className="flex gap-2">
                <Input aria-label="Website address" placeholder="yourshop.com" value={url} onChange={event => setUrl(event.target.value)} onKeyDown={event => event.key === 'Enter' && url && void read()} />
                <Button variant="outline" disabled={!url || busy} onClick={read}>
                    Read
                </Button>
            </div>
            {kit && (
                <div className="space-y-2 text-sm">
                    <p className="font-medium">{kit.name ?? kit.url}</p>
                    <div className="flex flex-wrap gap-1">
                        {kit.colors.map(colour => (
                            <span key={colour} title={colour} className="size-6 rounded border" style={{ background: colour }} />
                        ))}
                    </div>
                    <p className="text-muted-foreground">
                        {kit.suggestedHeadingFont} headings, {kit.suggestedBodyFont} text{kit.logo ? ', and its logo' : ''}.
                    </p>
                    <Button size="sm" disabled={busy} onClick={use}>
                        Use these
                    </Button>
                </div>
            )}
        </div>
    );
}

export function BrandSettingsPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = ['endofszn', 'storeBrand', activeChannel?.id];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(brandDocument) });
    const stored = data?.storeBrand;
    const [draft, setDraft] = useState<Draft>();
    const [picking, setPicking] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (stored) setDraft(draftOf(stored));
    }, [stored]);

    if (error) {
        return (
            <Page pageId="endofszn-brand-settings">
                <PageTitle>Brand</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="brand-unavailable">
                        <p className="text-sm text-muted-foreground">Select one of your stores to see its brand.</p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!stored || !draft) {
        return null;
    }

    const original = draftOf(stored);
    const changed = FIELDS.filter(field => draft[field] !== original[field]);
    const logoChanged = (draft.logo?.id ?? null) !== (original.logo?.id ?? null);
    const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => (current ? { ...current, [key]: value } : current));

    const save = async () => {
        setSaving(true);
        try {
            const input = {
                ...Object.fromEntries(changed.map(field => [field, draft[field] || null])),
                ...(logoChanged ? { logoId: draft.logo?.id ?? null } : {}),
            };
            await api.mutate(updateDocument, { input });
            await queryClient.invalidateQueries({ queryKey });
            toast.success('Brand saved');
        } catch (err) {
            toast.error(errorMessage(err, 'The brand could not be saved'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Page pageId="endofszn-brand-settings">
            <PageTitle>Brand</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    <Button disabled={(!changed.length && !logoChanged) || saving} onClick={save}>
                        {saving ? 'Saving…' : 'Save'}
                    </Button>
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="brand-logo" title="Logo" description="From your store's Assets. Without one, the store's name is shown.">
                    <div className="flex items-center gap-4">
                        {draft.logo ? (
                            <img src={`${draft.logo.preview}?preset=small`} alt={draft.logo.name} className="h-12 w-auto max-w-48 rounded border object-contain p-1" />
                        ) : (
                            <p className="text-sm text-muted-foreground">No logo</p>
                        )}
                        <Button variant="outline" size="sm" onClick={() => setPicking(true)}>
                            Choose from Assets
                        </Button>
                        {draft.logo && (
                            <Button variant="ghost" size="sm" onClick={() => set('logo', null)}>
                                Remove
                            </Button>
                        )}
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="brand-colours" title="Colours">
                    <div className="grid max-w-xl gap-5">
                        <Colour id="brand-primary" label="Primary colour" value={draft.primary} onChange={value => set('primary', value)} hint="Buttons, links and highlights. It's darkened or lightened where it would be hard to read." />
                        <Colour id="brand-accent" label="Accent colour" value={draft.accent} onChange={value => set('accent', value)} hint="A second colour, for gentle highlights." />
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="brand-type" title="Type and corners">
                    <div className="grid max-w-xl gap-5 sm:grid-cols-3">
                        <Choice id="brand-heading-font" label="Heading font" value={draft.headingFont} options={FONTS} onChange={value => set('headingFont', value)} />
                        <Choice id="brand-body-font" label="Body font" value={draft.bodyFont} options={FONTS} onChange={value => set('bodyFont', value)} />
                        <Choice id="brand-radius" label="Corner radius" value={draft.radius} options={RADII} onChange={value => set('radius', value)} />
                    </div>
                </PageBlock>
                <PageBlock column="side" blockId="brand-sample" title="Sample">
                    <Sample draft={draft} storeName={storeNameOf(activeChannel) ?? ''} />
                </PageBlock>
                <PageBlock column="side" blockId="brand-website" title="Import from a website" description="Reads the colours, fonts and logo of a public site, such as your current shop.">
                    <FromWebsite
                        onUse={(kit, logo) =>
                            setDraft(current =>
                                current && {
                                    ...current,
                                    primary: kit.colors[0] ?? current.primary,
                                    accent: kit.colors[1] ?? current.accent,
                                    headingFont: kit.suggestedHeadingFont,
                                    bodyFont: kit.suggestedBodyFont,
                                    logo: logo ?? current.logo,
                                },
                            )
                        }
                    />
                </PageBlock>
                <PageBlock column="side" blockId="brand-about" title="Where it's used">
                    <p className="text-sm text-muted-foreground">
                        The checkout, order emails and EndofSzn's standard storefront use your brand, and new studio designs start from it. A design you've
                        built keeps its own look.
                    </p>
                </PageBlock>
            </PageLayout>
            <AssetPickerDialog
                open={picking}
                onClose={() => setPicking(false)}
                onSelect={assets => {
                    const asset = assets[0];
                    if (asset) set('logo', { id: String(asset.id), name: asset.name, preview: asset.preview });
                    setPicking(false);
                }}
            />
        </Page>
    );
}
