import { defineDashboardExtension } from '@vendure/dashboard';
import { HistoryIcon } from 'lucide-react';
import { ActivityPage } from './activity-page';

defineDashboardExtension({
    routes: [
        {
            path: '/activity',
            component: () => <ActivityPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'activity',
                title: 'Activity',
                url: '/activity',
                icon: HistoryIcon,
                order: 2,
                requiresPermission: ['ManageStore'],
            },
        },
    ],
});
