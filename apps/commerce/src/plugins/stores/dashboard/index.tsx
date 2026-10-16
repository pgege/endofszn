import { defineDashboardExtension } from '@vendure/dashboard';
import { ReceiptIcon, StoreIcon } from 'lucide-react';
import { NameYourStore, StoreGate } from './name-your-store';
import { StoreSettingsPage } from './store-settings';
import { StoreTaxPage } from './store-tax';

defineDashboardExtension({
    routes: [
        { path: '/stores/new', authenticated: false, component: () => <NameYourStore /> },
        {
            path: '/store',
            component: () => <StoreSettingsPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'store',
                title: 'Store',
                url: '/store',
                icon: StoreIcon,
                order: 0,
                requiresPermission: ['ManageStore'],
            },
        },
        {
            path: '/tax',
            component: () => <StoreTaxPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'store-tax',
                title: 'Tax',
                url: '/tax',
                icon: ReceiptIcon,
                order: 3,
                requiresPermission: ['ManageStore'],
            },
        },
    ],
    customProviders: [{ id: 'endofszn-store-gate', component: StoreGate }],
});
