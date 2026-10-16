import { defineDashboardExtension } from '@vendure/dashboard';
import { CreditCardIcon, PercentIcon } from 'lucide-react';
import { PaymentsSettingsPage } from './payments-settings';
import { PlatformFeesPage } from './platform-fees';

defineDashboardExtension({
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
