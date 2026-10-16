import { graphql } from '@/gql';
import { loadConnectAndInitialize } from '@stripe/connect-js';
import {
    ConnectAccountManagement,
    ConnectAccountOnboarding,
    ConnectBalances,
    ConnectComponentsProvider,
    ConnectDocuments,
    ConnectNotificationBanner,
    ConnectPayments,
    ConnectPayouts,
} from '@stripe/react-connect-js';
import { api, PageBlock } from '@vendure/dashboard';
import { useEffect, useState } from 'react';

const accountSessionDocument = graphql(`
    mutation EndofsznStripeAccountSession {
        createStripeAccountSession {
            clientSecret
        }
    }
`);

function cssColor(name: string, fallback: string): string {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!value || !context) return fallback;
    context.fillStyle = fallback;
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}

function appearance() {
    return {
        overlays: 'dialog' as const,
        variables: {
            colorPrimary: cssColor('--primary', '#1f2328'),
            colorBackground: cssColor('--background', '#ffffff'),
            colorText: cssColor('--foreground', '#1f2328'),
            colorSecondaryText: cssColor('--muted-foreground', '#6b7280'),
            colorBorder: cssColor('--border', '#d1d5db'),
            borderRadius: getComputedStyle(document.documentElement).getPropertyValue('--radius').trim() || '4px',
            fontFamily: getComputedStyle(document.body).fontFamily,
        },
    };
}

export default function StripeComponents({ publishableKey, onboarding, onExit }: { publishableKey: string; onboarding: boolean; onExit: () => void }) {
    const [instance] = useState(() =>
        loadConnectAndInitialize({
            publishableKey,
            fetchClientSecret: async () => (await api.mutate(accountSessionDocument, {})).createStripeAccountSession.clientSecret,
            appearance: appearance(),
        }),
    );

    useEffect(() => {
        const observer = new MutationObserver(() => instance.update({ appearance: appearance() }));
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
        return () => observer.disconnect();
    }, [instance]);

    return (
        <ConnectComponentsProvider connectInstance={instance}>
            {onboarding ? (
                <PageBlock column="main" blockId="payments-onboarding" title="Set up payments">
                    <ConnectAccountOnboarding onExit={onExit} />
                </PageBlock>
            ) : (
                <>
                    <PageBlock column="main" blockId="payments-notifications">
                        <ConnectNotificationBanner />
                    </PageBlock>
                    <PageBlock column="main" blockId="payments-balance" title="Balance">
                        <ConnectBalances />
                    </PageBlock>
                    <PageBlock column="main" blockId="payments-payouts" title="Payouts">
                        <ConnectPayouts />
                    </PageBlock>
                    <PageBlock column="main" blockId="payments-list" title="Card payments">
                        <p className="mb-4 text-sm text-muted-foreground">Refunds happen from the order, so they show in the order's history and the activity log.</p>
                        <ConnectPayments />
                    </PageBlock>
                    <PageBlock column="main" blockId="payments-account" title="Business and bank details">
                        <ConnectAccountManagement />
                    </PageBlock>
                    <PageBlock column="main" blockId="payments-documents" title="Documents">
                        <ConnectDocuments />
                    </PageBlock>
                </>
            )}
        </ConnectComponentsProvider>
    );
}
