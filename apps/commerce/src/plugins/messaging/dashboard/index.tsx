import { defineDashboardExtension } from '@vendure/dashboard';
import { BellRingIcon, MailIcon, SendIcon } from 'lucide-react';
import { EmailSendingPage } from './email-sending';
import { NotificationSettingsPage } from './notification-settings';
import { NotificationsBell } from './notifications-bell';
import { PlatformMessagingPage } from './platform-messaging';

defineDashboardExtension({
    // The store's notifications take the place of Vendure's alerts bell, whose only alert (buffered search indexing)
    // can't happen here: search updates aren't buffered (vendure-config.ts).
    toolbarItems: [{ id: 'endofszn-notifications', component: NotificationsBell, position: { itemId: 'alerts', order: 'replace' } }],
    routes: [
        {
            path: '/notifications',
            component: () => <NotificationSettingsPage />,
            navMenuItem: { sectionId: 'settings', id: 'endofszn-notifications', title: 'Notifications', url: '/notifications', icon: BellRingIcon, order: 4, requiresPermission: ['ManageMarketing'] },
        },
        {
            path: '/email-sending',
            component: () => <EmailSendingPage />,
            navMenuItem: { sectionId: 'settings', id: 'endofszn-email-sending', title: 'Email sending', url: '/email-sending', icon: SendIcon, order: 5, requiresPermission: ['ManageMarketing'] },
        },
        {
            path: '/platform-email',
            component: () => <PlatformMessagingPage />,
            navMenuItem: { sectionId: 'settings', id: 'endofszn-platform-email', title: 'Platform email', url: '/platform-email', icon: MailIcon, order: 91, requiresPermission: ['SuperAdmin'] },
        },
    ],
});
