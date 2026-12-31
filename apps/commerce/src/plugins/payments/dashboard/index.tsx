import { defineDashboardExtension } from '@vendure/dashboard';
import { CreditCardIcon, PercentIcon } from 'lucide-react';
import { CardPaymentProblems, useCardPaymentProblems } from './card-payment-problems';
import { PaymentsSettingsPage } from './payments-settings';
import { PlatformFeesPage } from './platform-fees';

defineDashboardExtension({
    pageBlocks: [
        {
            id: 'card-payment-problems',
            title: 'Card payment problems',
            location: { pageId: 'order-detail', column: 'main', position: { blockId: 'payment-details', order: 'after' } },
            requiresPermission: ['ReadOrder'],
            // Only on the rare order with something for a person to decide (hooks are allowed here).
            shouldRender: context => !!useCardPaymentProblems(context.entity?.id),
            component: ({ context }) => <CardPaymentProblems orderId={context.entity?.id} currency={context.entity?.currencyCode ?? 'USD'} />,
        },
    ],
    routes: [
        {
            path: '/payments',
            component: () => <PaymentsSettingsPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'store-payments',
                title: 'Payments',
                url: '/payments',
                icon: CreditCardIcon,
                order: 2,
                requiresPermission: ['ManageStore'],
            },
        },
        {
            path: '/platform-fees',
            component: () => <PlatformFeesPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'platform-fees',
                title: 'Platform fees',
                url: '/platform-fees',
                icon: PercentIcon,
                order: 90,
                requiresPermission: ['SuperAdmin'],
            },
        },
    ],
});
