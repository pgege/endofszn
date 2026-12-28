import { defineDashboardExtension } from '@vendure/dashboard';
import { LayoutTemplateIcon, StoreIcon } from 'lucide-react';
import { ChangesWaitingWidget } from './changes-widget';
import { DesignPage } from './design-page';
import { DesignsPage } from './designs-page';

const SECTION = 'storefront';

defineDashboardExtension({
    // The section the storefront pages share (declared by the studio extension today); added here when it's missing, so
    // Designs keeps its place once the studio goes.
    navSections: config => {
        const item = { id: 'storefront-designs', title: 'Designs', url: '/designs', icon: LayoutTemplateIcon, order: 1, requiresPermission: ['ReadCatalog'] };
        const sections = config.sections.some(section => section.id === SECTION)
            ? config.sections
            : [...config.sections, { id: SECTION, title: 'Storefront', icon: StoreIcon, placement: 'top' as const, order: 450, items: [] }];
        return {
            ...config,
            sections: sections.map(section =>
                section.id === SECTION && 'items' in section ? { ...section, items: [...(section.items ?? []).filter(existing => existing.id !== item.id), item] } : section,
            ),
        };
    },
    routes: [
        { path: '/designs', component: () => <DesignsPage /> },
        { path: '/designs/$id', component: route => <DesignPage id={(route.useParams() as { id: string }).id} /> },
    ],
    insights: {
        widgets: [
            {
                id: 'endofszn-designs-changes-waiting',
                name: 'Changes waiting',
                component: ChangesWaitingWidget,
                defaultSize: { w: 6, h: 5 },
                minSize: { w: 4, h: 4 },
                requiresPermissions: ['ManageStore'],
            },
        ],
    },
});
