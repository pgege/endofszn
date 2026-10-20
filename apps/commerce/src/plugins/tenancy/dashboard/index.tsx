import { defineDashboardExtension } from '@vendure/dashboard';
import { ImagesIcon, ScrollTextIcon } from 'lucide-react';
import { OpenSourceLicencesPage } from './open-source-licences';
import { CompleteSignIn, SignIn, SignOutRedirect } from './sign-in';

const PLATFORM_ONLY = new Set(['channels', 'countries', 'zones', 'tax-categories', 'tax-rates']);

defineDashboardExtension({
    routes: [
        { path: '/signin', authenticated: false, component: () => <SignIn /> },
        { path: '/auth/complete', authenticated: false, component: () => <CompleteSignIn /> },
        {
            path: '/open-source-licences',
            component: () => <OpenSourceLicencesPage />,
            navMenuItem: {
                sectionId: 'settings',
                id: 'open-source-licences',
                title: 'Open-source licences',
                url: '/open-source-licences',
                icon: ScrollTextIcon,
                order: 10_000,
            },
        },
    ],
    customProviders: [{ id: 'endofszn-sign-out', component: SignOutRedirect }],
    navSections: config => {
        const assets = config.sections
            .flatMap(section => ('items' in section ? (section.items ?? []) : []))
            .find(item => item.id === 'assets');
        return {
            sections: [
                ...config.sections.map(section =>
                    'items' in section && section.items
                        ? {
                              ...section,
                              items: section.items
                                  .filter(item => item !== assets)
                                  .map(item =>
                                      PLATFORM_ONLY.has(item.id) ? { ...item, requiresPermission: ['SuperAdmin'] } : item,
                                  ),
                          }
                        : section,
                ),
                ...(assets ? [{ ...assets, icon: ImagesIcon, placement: 'top' as const, order: 250 }] : []),
            ],
        };
    },
});
