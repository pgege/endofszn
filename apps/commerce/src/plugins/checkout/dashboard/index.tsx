import { defineDashboardExtension } from '@vendure/dashboard';
import { ShoppingBagIcon, ShoppingCartIcon } from 'lucide-react';
import { CartSettingsPage } from './cart-settings';
import { CheckoutSettingsPage } from './checkout-settings';

defineDashboardExtension({
    routes: [
        {
            path: '/cart-settings',
            component: () => <CartSettingsPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'store-cart',
                title: 'Cart',
                url: '/cart-settings',
                icon: ShoppingBagIcon,
                order: 3,
                requiresPermission: ['ManageStore'],
            },
        },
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
