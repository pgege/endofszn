import { defineDashboardExtension } from '@vendure/dashboard';
import { WandSparklesIcon } from 'lucide-react';
import { lazy, Suspense } from 'react';

const StudioPage = lazy(() => import('./studio-page'));

function Studio({ designId }: { designId?: string }) {
    return (
        <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Opening the studio…</p>}>
            <StudioPage designId={designId} />
        </Suspense>
    );
}

defineDashboardExtension({
    routes: [
        {
            path: '/studio',
            component: () => <Studio />,
            navMenuItem: {
                sectionId: 'storefront',
                id: 'storefront-studio',
                title: 'Studio',
                url: '/studio',
                icon: WandSparklesIcon,
                order: 0,
                requiresPermission: ['ReadCatalog'],
            },
        },
        {
            path: '/studio/$',
            component: route => <Studio designId={(route.useParams() as { _splat?: string })._splat} />,
        },
    ],
});
