import { graphql, ResultOf } from '@/gql';
import { useQuery } from '@tanstack/react-query';
import { api, Badge, Button, Label, Page, PageBlock, PageLayout, PageTitle, RadioGroup, RadioGroupItem, toast, useChannel } from '@vendure/dashboard';
import { lazy, Suspense, useState } from 'react';
import { feeText } from './fee-text';

const StripeComponents = lazy(() => import('./stripe-components'));

const storePaymentsDocument = graphql(`
    query EndofsznStorePayments($refresh: Boolean) {
        storePayments(refresh: $refresh) {
            configured
            status
            canTakeCards
            canReceivePayouts
            requirementsDue
            publishableKey
            platformFee {
                enabled
                percentBps
                fixedMinor
            }
        }
        activeChannel {
            id
            defaultCurrencyCode
        }
    }
`);

const startDocument = graphql(`
    mutation EndofsznStartStorePayments($businessType: StoreBusinessType!) {
        startStorePayments(businessType: $businessType) {
            status
        }
    }
`);

type Status = ResultOf<typeof storePaymentsDocument>['storePayments']['status'];
type BusinessType = 'INDIVIDUAL' | 'COMPANY';

const BUSINESS_TYPES: Array<{ value: BusinessType; label: string; detail: string }> = [
    { value: 'INDIVIDUAL', label: 'As myself', detail: 'An individual or sole proprietor, using your Social Security number.' },
    { value: 'COMPANY', label: 'As a registered business', detail: 'A company, LLC or partnership with its own tax ID (EIN).' },
];

const STATUS: Record<Status, { label: string; text: string; variant: 'outline' | 'warning' | 'success' | 'destructive' }> = {
    NOT_STARTED: { label: 'Not set up', text: '', variant: 'outline' },
    IN_REVIEW: { label: 'In review', text: 'Stripe is checking your details. This usually takes a few minutes.', variant: 'outline' },
    ACTION_NEEDED: { label: 'Action needed', text: 'Stripe needs a few more details before the store can take card payments.', variant: 'warning' },
    LIVE: { label: 'Live', text: 'Shoppers can pay by card, and Stripe pays your balance out to your bank.', variant: 'success' },
    REJECTED: { label: 'Rejected', text: "Stripe turned this account down, so the store can't take card payments.", variant: 'destructive' },
};

export function PaymentsSettingsPage() {
    const { activeChannel } = useChannel();
    const queryKey = ['endofszn', 'storePayments', activeChannel?.id];
    const { data, error, refetch } = useQuery({ queryKey, queryFn: () => api.query(storePaymentsDocument, { refresh: true }) });
    const [starting, setStarting] = useState(false);
    const [onboarding, setOnboarding] = useState(false);
    const [businessType, setBusinessType] = useState<BusinessType>();

    if (error) {
        return (
            <Page pageId="endofszn-payments">
                <PageTitle>Payments</PageTitle>
                <PageLayout>
                    <PageBlock column="main" blockId="payments-unavailable">
                        <p className="text-sm text-muted-foreground">
                            Only the store's owners can set up and see its payments. Select one of your stores to continue.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!data) {
        return null;
    }
    const payments = data.storePayments;
    const currency = data.activeChannel.defaultCurrencyCode;

    const start = async () => {
        if (!businessType) return;
        setStarting(true);
        try {
            await api.mutate(startDocument, { businessType });
            await refetch();
            setOnboarding(true);
        } catch (err) {
            toast.error((err as Error).message || 'Payments could not be set up. Please try again.');
        } finally {
            setStarting(false);
        }
    };

    const finishedOnboarding = () => {
        setOnboarding(false);
        void refetch();
    };

    const status = STATUS[payments.status];
    const showOnboarding = onboarding || (payments.status !== 'LIVE' && payments.status !== 'REJECTED' && payments.requirementsDue > 0);

    return (
        <Page pageId="endofszn-payments">
            <PageTitle>Payments</PageTitle>
            <PageLayout>
                {!payments.configured ? (
                    <PageBlock column="main" blockId="payments-unconfigured">
                        <p className="text-sm text-muted-foreground">
                            Card payments aren't available on EndofSzn yet. Shoppers can't pay by card until they are.
                        </p>
                    </PageBlock>
                ) : payments.status === 'NOT_STARTED' ? (
                    <PageBlock column="main" blockId="payments-start" title="Take card payments">
                        <div className="flex max-w-xl flex-col items-start gap-5">
                            <p className="text-sm text-muted-foreground">
                                Stripe handles card payments and pays your sales out to your bank. Banks require Stripe to confirm who you are, so
                                Stripe's form asks for a few personal details and texts you a code. Your name and email come from your EndofSzn
                                account, and you can add your bank account after you start taking payments.
                            </p>
                            <div className="flex flex-col gap-3">
                                <Label>How do you sell?</Label>
                                <RadioGroup value={businessType ?? ''} onValueChange={value => setBusinessType(value as BusinessType)}>
                                    {BUSINESS_TYPES.map(option => (
                                        <label key={option.value} className="flex cursor-pointer items-start gap-3">
                                            <RadioGroupItem value={option.value} className="mt-0.5" />
                                            <span className="flex flex-col gap-0.5">
                                                <span className="text-sm font-medium">{option.label}</span>
                                                <span className="text-sm text-muted-foreground">{option.detail}</span>
                                            </span>
                                        </label>
                                    ))}
                                </RadioGroup>
                            </div>
                            <Button onClick={start} disabled={starting || !businessType}>
                                {starting ? 'One moment…' : 'Set up payments'}
                            </Button>
                        </div>
                    </PageBlock>
                ) : (
                    <>
                        <PageBlock column="main" blockId="payments-status" title="Status">
                            <div className="flex flex-col gap-2">
                                <div>
                                    <Badge variant={status.variant}>{status.label}</Badge>
                                </div>
                                <p className="text-sm text-muted-foreground">{status.text}</p>
                                {payments.status === 'LIVE' && !payments.canReceivePayouts && (
                                    <p className="text-sm text-muted-foreground">
                                        Add your bank account under Payouts below so Stripe can pay you. Until then, your sales wait in your Stripe balance.
                                    </p>
                                )}
                            </div>
                        </PageBlock>
                        <PageBlock column="main" blockId="payments-fee" title="Fees">
                            <p className="text-sm text-muted-foreground">
                                {payments.platformFee.enabled
                                    ? `EndofSzn's fee is ${feeText(payments.platformFee, currency)} of each card payment. `
                                    : 'EndofSzn takes no fee on your card payments. '}
                                Stripe's processing fees also come out of each payment. A refund returns EndofSzn's share of it.
                            </p>
                        </PageBlock>
                        {payments.publishableKey && (
                            <PageBlock column="main" blockId="payments-stripe" title={showOnboarding ? 'Set up payments' : undefined}>
                                <Suspense fallback={<p className="text-sm text-muted-foreground">Loading Stripe…</p>}>
                                    <StripeComponents publishableKey={payments.publishableKey} onboarding={showOnboarding} onExit={finishedOnboarding} />
                                </Suspense>
                            </PageBlock>
                        )}
                    </>
                )}
            </PageLayout>
        </Page>
    );
}
