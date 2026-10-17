import { defineDashboardExtension } from '@vendure/dashboard';
import { ShoppingCartIcon } from 'lucide-react';
import { CheckoutSettingsPage } from './checkout-settings';

defineDashboardExtension({
    routes: [
        {
            path: '/checkout-settings',
            component: () => <CheckoutSettingsPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'store-checkout',
                title: 'Checkout',
                url: '/checkout-settings',
                icon: ShoppingCartIcon,
                order: 3,
                requiresPermission: ['ManageStore'],
            },
        },
    ],
});
