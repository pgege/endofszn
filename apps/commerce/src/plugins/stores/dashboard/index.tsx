import { defineDashboardExtension } from '@vendure/dashboard';
import { StoreIcon } from 'lucide-react';
import { NameYourStore, StoreGate } from './name-your-store';
import { StoreSettingsPage } from './store-settings';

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
    ],
    customProviders: [{ id: 'endofszn-store-gate', component: StoreGate }],
});
