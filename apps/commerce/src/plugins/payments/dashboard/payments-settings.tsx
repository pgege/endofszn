import { graphql, ResultOf } from '@/gql';
import { useQuery } from '@tanstack/react-query';
import { api, Badge, Button, Page, PageBlock, PageLayout, PageTitle, toast, useChannel } from '@vendure/dashboard';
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
    mutation EndofsznStartStorePayments {
        startStorePayments {
            status
        }
    }
`);

type Status = ResultOf<typeof storePaymentsDocument>['storePayments']['status'];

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
        setStarting(true);
        try {
            await api.mutate(startDocument, {});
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
                        <div className="flex max-w-xl flex-col items-start gap-4">
                            <p className="text-sm text-muted-foreground">
                                Stripe handles card payments and pays your sales out to your bank. You give your business and bank details in
                                Stripe's form here; Stripe checks them, and may text the store owner's phone a code before showing or changing bank
                                details.
                            </p>
                            <Button onClick={start} disabled={starting}>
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
                                    <p className="text-sm text-muted-foreground">Payouts to your bank are paused until Stripe has what it needs.</p>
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
