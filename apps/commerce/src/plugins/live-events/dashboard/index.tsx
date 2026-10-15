import { defineDashboardExtension } from '@vendure/dashboard';
import { LiveUpdates } from './live-updates';

defineDashboardExtension({
    customProviders: [{ id: 'endofszn-live-updates', component: LiveUpdates }],
});
