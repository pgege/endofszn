import { defineDashboardExtension } from '@vendure/dashboard';
import { CompleteSignIn, SignIn, SignOutRedirect } from './sign-in';

const PLATFORM_ONLY = new Set(['channels', 'countries', 'zones', 'tax-categories', 'tax-rates']);

defineDashboardExtension({
    routes: [
        { path: '/signin', authenticated: false, component: () => <SignIn /> },
        { path: '/auth/complete', authenticated: false, component: () => <CompleteSignIn /> },
    ],
    customProviders: [{ id: 'endofszn-sign-out', component: SignOutRedirect }],
    navSections: config => ({
        sections: config.sections.map(section =>
            'items' in section && section.items
                ? {
                      ...section,
                      items: section.items.map(item =>
                          PLATFORM_ONLY.has(item.id) ? { ...item, requiresPermission: ['SuperAdmin'] } : item,
                      ),
                  }
                : section,
        ),
    }),
});
