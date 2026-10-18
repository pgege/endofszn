import { defineDashboardExtension } from '@vendure/dashboard';
import { PaletteIcon } from 'lucide-react';
import { BrandSettingsPage } from './brand-settings';

defineDashboardExtension({
    routes: [
        {
            path: '/brand',
            component: () => <BrandSettingsPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'store-brand',
                title: 'Brand',
                url: '/brand',
                icon: PaletteIcon,
                order: 1,
                requiresPermission: ['ManageStore'],
            },
        },
    ],
});
