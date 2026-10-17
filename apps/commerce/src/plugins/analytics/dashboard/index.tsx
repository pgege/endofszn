import { defineDashboardExtension } from '@vendure/dashboard';
import { StorefrontFunnelWidget, StorefrontWebVitalsWidget } from './widgets';

defineDashboardExtension({
    insights: {
        widgets: [
            {
                id: 'endofszn-storefront-funnel',
                name: 'Storefront funnel',
                component: StorefrontFunnelWidget,
                defaultSize: { w: 6, h: 5 },
                minSize: { w: 4, h: 5 },
                defaultConfig: { days: 30 },
                requiresPermissions: ['ReadOrder'],
            },
            {
                id: 'endofszn-storefront-web-vitals',
                name: 'Speed for real shoppers',
                component: StorefrontWebVitalsWidget,
                defaultSize: { w: 6, h: 5 },
                minSize: { w: 4, h: 5 },
                defaultConfig: { days: 30 },
                requiresPermissions: ['ReadOrder'],
            },
        ],
    },
});
