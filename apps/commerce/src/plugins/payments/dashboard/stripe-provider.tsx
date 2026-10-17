import { graphql } from '@/gql';
import { loadConnectAndInitialize } from '@stripe/connect-js/pure';
import { ConnectComponentsProvider } from '@stripe/react-connect-js';
import { api } from '@vendure/dashboard';
import { ReactNode, useEffect, useState } from 'react';

const accountSessionDocument = graphql(`
    mutation EndofsznStripeAccountSession {
        createStripeAccountSession {
            clientSecret
        }
    }
`);

const UNSET = '#010203';

function painter() {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    return (value: string, base?: string): string | undefined => {
        if (!context || !value) return undefined;
        context.clearRect(0, 0, 1, 1);
        if (base) {
            context.fillStyle = base;
            context.fillRect(0, 0, 1, 1);
        }
        context.fillStyle = UNSET;
        context.fillStyle = value;
        if (context.fillStyle === UNSET) return undefined;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        return `#${[pixel[0], pixel[1], pixel[2]].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
    };
}

function appearance() {
    const paint = painter();
    const root = getComputedStyle(document.documentElement);
    const token = (name: string) => root.getPropertyValue(name).trim();
    const tint = (name: string, percent: number) => `color-mix(in oklab, ${token(name)} ${percent}%, transparent)`;
    const dark = document.documentElement.classList.contains('dark');
    const card = paint(token('--card')) ?? '#ffffff';
    const on = (value: string) => paint(value, card);
    const primary = on(token('--primary'));
    const field = dark ? on(tint('--input', 30)) : card;
    const badge = (name: string) => ({ background: on(tint(name, dark ? 20 : 10)), text: on(token(name)), border: on(token(`${name}-border`)) });
    const success = badge('--success');
    const warning = badge('--warning');
    const danger = badge('--destructive');
    return {
        overlays: 'dialog' as const,
        variables: {
            fontFamily: getComputedStyle(document.body).fontFamily,
            borderRadius: '8px',
            buttonBorderRadius: '4px',
            formBorderRadius: '4px',
            badgeBorderRadius: '24px',
            overlayBorderRadius: '8px',
            colorPrimary: primary,
            colorBackground: card,
            colorText: on(token('--card-foreground')),
            colorSecondaryText: on(token('--muted-foreground')),
            colorDanger: on(token('--destructive')),
            colorBorder: on(token('--border')),
            offsetBackgroundColor: on(token('--muted')),
            formBackgroundColor: field,
            formHighlightColorBorder: on(token('--ring')),
            formAccentColor: primary,
            buttonPrimaryColorBackground: primary,
            buttonPrimaryColorBorder: primary,
            buttonPrimaryColorText: on(token('--primary-foreground')),
            buttonSecondaryColorBackground: field,
            buttonSecondaryColorBorder: on(token('--input')),
            buttonSecondaryColorText: on(token('--foreground')),
            badgeNeutralColorBackground: on(token('--secondary')),
            badgeNeutralColorText: on(token('--secondary-foreground')),
            badgeNeutralColorBorder: on(token('--border')),
            badgeSuccessColorBackground: success.background,
            badgeSuccessColorText: success.text,
            badgeSuccessColorBorder: success.border,
            badgeWarningColorBackground: warning.background,
            badgeWarningColorText: warning.text,
            badgeWarningColorBorder: warning.border,
            badgeDangerColorBackground: danger.background,
            badgeDangerColorText: danger.text,
            badgeDangerColorBorder: danger.border,
            overlayBackdropColor: 'rgba(0, 0, 0, 0.5)',
        },
    };
}

export function StripeProvider({ publishableKey, children }: { publishableKey: string; children: ReactNode }) {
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

    return <ConnectComponentsProvider connectInstance={instance}>{children}</ConnectComponentsProvider>;
}
