import { graphql, ResultOf } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    api,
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
    Switch,
    Textarea,
    toast,
    useChannel,
} from '@vendure/dashboard';
import { ReactNode, useEffect, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';

const settingsDocument = graphql(`
    query EndofsznStoreCheckoutSettings {
        storeCheckoutSettings {
            phone
            company
            marketingOptIn
            marketingOptInLabel
            wallets
            paymentLayout
            discountCode
            orderNotes
            refundPolicyUrl
            privacyPolicyUrl
            termsUrl
            shippingPolicyUrl
            supportEmail
            supportPhone
            thankYouMessage
        }
    }
`);

const updateDocument = graphql(`
    mutation EndofsznUpdateStoreCheckoutSettings($input: UpdateStoreCheckoutSettingsInput!) {
        updateStoreCheckoutSettings(input: $input) {
            phone
        }
    }
`);

type Settings = ResultOf<typeof settingsDocument>['storeCheckoutSettings'];
type Draft = { [K in keyof Settings]: Settings[K] extends string | null | undefined ? string : Settings[K] };

const FIELD_MODES = [
    { value: 'HIDDEN', label: 'Hidden' },
    { value: 'OPTIONAL', label: 'Optional' },
    { value: 'REQUIRED', label: 'Required' },
];
const DISCOUNT_FIELDS = [
    { value: 'COLLAPSED', label: "Behind an 'Add discount code' link" },
    { value: 'OPEN', label: 'Always open' },
    { value: 'HIDDEN', label: 'Hidden' },
];
const LAYOUTS = [
    { value: 'TABS', label: 'Tabs' },
    { value: 'ACCORDION', label: 'Accordion (best with more than four methods)' },
];
const TEXT_FIELDS = ['marketingOptInLabel', 'refundPolicyUrl', 'privacyPolicyUrl', 'termsUrl', 'shippingPolicyUrl', 'supportEmail', 'supportPhone', 'thankYouMessage'] as const;

function draftOf(settings: Settings): Draft {
    return Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, value ?? ''])) as Draft;
}

function Choice({ id, label, value, options, onChange, hint }: { id: string; label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void; hint?: string }) {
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
            {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
        </div>
    );
}

function Toggle({ id, label, checked, onChange, hint }: { id: string; label: string; checked: boolean; onChange: (value: boolean) => void; hint?: ReactNode }) {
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

function Text({ id, label, value, onChange, placeholder, type = 'text' }: { id: string; label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string }) {
    return (
        <div className="flex flex-col gap-2">
            <Label htmlFor={id}>{label}</Label>
            <Input id={id} type={type} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} />
        </div>
    );
}

export function CheckoutSettingsPage() {
    const { activeChannel } = useChannel();
    const queryClient = useQueryClient();
    const queryKey = ['endofszn', 'storeCheckoutSettings', activeChannel?.id];
    const { data, error } = useQuery({ queryKey, queryFn: () => api.query(settingsDocument) });
    const settings = data?.storeCheckoutSettings;
    const [draft, setDraft] = useState<Draft>();
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (settings) setDraft(draftOf(settings));
    }, [settings]);

    if (error) {
        return (
            <Page pageId="endofszn-checkout-settings">
                <PageTitle>Checkout</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="checkout-unavailable">
                        <p className="text-sm text-muted-foreground">Only the store's owners can change its checkout. Select one of your stores to continue.</p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!settings || !draft) {
        return null;
    }

    const original = draftOf(settings);
    const changed = (Object.keys(draft) as Array<keyof Draft>).filter(key => draft[key] !== original[key]);
    const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => (current ? { ...current, [key]: value } : current));

    const save = async () => {
        setSaving(true);
        try {
            const input = Object.fromEntries(changed.map(key => [key, (TEXT_FIELDS as readonly string[]).includes(key) ? String(draft[key]).trim() : draft[key]]));
            await api.mutate(updateDocument, { input });
            await queryClient.invalidateQueries({ queryKey });
            toast.success('Checkout settings saved');
        } catch (err) {
            toast.error(errorMessage(err, 'The checkout settings could not be saved'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Page pageId="endofszn-checkout-settings">
            <PageTitle>Checkout</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    <Button disabled={!changed.length || saving} onClick={save}>
                        {saving ? 'Saving…' : 'Save'}
                    </Button>
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="checkout-delivery" title="Contact and delivery" description="Shoppers always give their email, name and address.">
                    <div className="grid max-w-xl gap-5 sm:grid-cols-2">
                        <Choice
                            id="checkout-phone"
                            label="Phone number"
                            value={draft.phone}
                            options={FIELD_MODES}
                            onChange={value => set('phone', value as Draft['phone'])}
                            hint="Shown as “only for delivery questions”."
                        />
                        <Choice id="checkout-company" label="Company name" value={draft.company} options={FIELD_MODES} onChange={value => set('company', value as Draft['company'])} />
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="checkout-payment" title="Payment">
                    <div className="flex max-w-xl flex-col gap-5">
                        <Toggle
                            id="checkout-wallets"
                            label="Apple Pay, Google Pay and Link"
                            checked={draft.wallets}
                            onChange={value => set('wallets', value)}
                            hint="Shown at the top of the checkout when the shopper's device has them. Most shoppers on phones pay this way."
                        />
                        <div className="grid gap-5 sm:grid-cols-2">
                            <Choice id="checkout-layout" label="Payment methods" value={draft.paymentLayout} options={LAYOUTS} onChange={value => set('paymentLayout', value as Draft['paymentLayout'])} />
                            <Choice id="checkout-discount" label="Discount code field" value={draft.discountCode} options={DISCOUNT_FIELDS} onChange={value => set('discountCode', value as Draft['discountCode'])} />
                        </div>
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="checkout-extras" title="Extras">
                    <div className="flex max-w-xl flex-col gap-5">
                        <Toggle
                            id="checkout-optin"
                            label="Marketing email box"
                            checked={draft.marketingOptIn}
                            onChange={value => set('marketingOptIn', value)}
                            hint="Always unticked; the order shows whether the shopper ticked it."
                        />
                        {draft.marketingOptIn && (
                            <Text id="checkout-optin-label" label="Box label" value={draft.marketingOptInLabel} onChange={value => set('marketingOptInLabel', value)} />
                        )}
                        <Toggle id="checkout-notes" label="Order notes" checked={draft.orderNotes} onChange={value => set('orderNotes', value)} hint="Shoppers can leave a note of up to 500 characters." />
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="checkout-policies" title="Policies and support" description="Linked in the checkout's footer. Leave a link empty to hide it.">
                    <div className="grid max-w-xl gap-5 sm:grid-cols-2">
                        <Text id="checkout-refund" label="Refund policy" value={draft.refundPolicyUrl} placeholder="https://" onChange={value => set('refundPolicyUrl', value)} />
                        <Text id="checkout-shipping" label="Shipping policy" value={draft.shippingPolicyUrl} placeholder="https://" onChange={value => set('shippingPolicyUrl', value)} />
                        <Text id="checkout-privacy" label="Privacy policy" value={draft.privacyPolicyUrl} placeholder="https://" onChange={value => set('privacyPolicyUrl', value)} />
                        <Text id="checkout-terms" label="Terms of service" value={draft.termsUrl} placeholder="https://" onChange={value => set('termsUrl', value)} />
                        <Text id="checkout-support-email" label="Support email" type="email" value={draft.supportEmail} onChange={value => set('supportEmail', value)} />
                        <Text id="checkout-support-phone" label="Support phone" type="tel" value={draft.supportPhone} onChange={value => set('supportPhone', value)} />
                    </div>
                </PageBlock>
                <PageBlock column="main" blockId="checkout-thanks" title="Thank-you page">
                    <div className="flex max-w-xl flex-col gap-2">
                        <Label htmlFor="checkout-thanks">Message after the order details</Label>
                        <Textarea id="checkout-thanks" value={draft.thankYouMessage} maxLength={500} rows={3} onChange={event => set('thankYouMessage', event.target.value)} />
                    </div>
                </PageBlock>
                <PageBlock column="side" blockId="checkout-about" title="About the checkout">
                    <p className="text-sm text-muted-foreground">
                        Every store uses EndofSzn's checkout, with your store's name and brand. You choose these options; EndofSzn keeps the layout,
                        validation and legal text, so it stays fast, accessible and secure.
                    </p>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
