import { defineDashboardExtension } from '@vendure/dashboard';
import { PaletteIcon, StoreIcon } from 'lucide-react';
import { DesignPage } from './design-page';

defineDashboardExtension({
    navSections: [{ id: 'storefront', title: 'Storefront', icon: StoreIcon, placement: 'top', order: 450 }],
    routes: [
        {
            path: '/design',
            component: () => <DesignPage />,
            navMenuItem: {
                sectionId: 'storefront',
                id: 'store-design',
                title: 'Design',
                url: '/design',
                icon: PaletteIcon,
                order: 1,
                requiresPermission: ['ManageStore'],
            },
        },
        {
            path: '/design/$',
            component: route => <DesignPage splat={(route.useParams() as { _splat?: string })._splat} />,
        },
    ],
});
