import { defineDashboardExtension } from '@vendure/dashboard';
import { AssistantButton } from './assistant-button';
import { AssistantProvider } from './assistant-provider';

defineDashboardExtension({
    customProviders: [{ id: 'endofszn-assistant', component: AssistantProvider }],
    toolbarItems: [{ id: 'endofszn-assistant', component: AssistantButton, position: { itemId: 'alerts', order: 'before' } }],
});
