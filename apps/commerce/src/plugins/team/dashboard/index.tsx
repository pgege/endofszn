import { defineDashboardExtension } from '@vendure/dashboard';
import { UsersIcon } from 'lucide-react';
import { TeamSettingsPage } from './team-settings';

defineDashboardExtension({
    routes: [
        {
            path: '/team',
            component: () => <TeamSettingsPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'team',
                title: 'Team',
                url: '/team',
                icon: UsersIcon,
                order: 1,
                requiresPermission: ['ManageStore'],
            },
        },
    ],
});
