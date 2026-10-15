import { defineDashboardExtension } from '@vendure/dashboard';
import { NameYourStore, StoreGate } from './name-your-store';

defineDashboardExtension({
    routes: [{ path: '/stores/new', authenticated: false, component: () => <NameYourStore /> }],
    customProviders: [{ id: 'endofszn-store-gate', component: StoreGate }],
});
