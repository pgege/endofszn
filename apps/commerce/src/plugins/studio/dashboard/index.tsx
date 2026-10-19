import { defineDashboardExtension, useNavigate } from '@vendure/dashboard';
import { ImagesIcon, StoreIcon, WandSparklesIcon } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';

const StudioPage = lazy(() => import('./studio-page'));

function Studio({ designId }: { designId?: string }) {
    return (
        <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Opening the studio…</p>}>
            <StudioPage designId={designId} />
        </Suspense>
    );
}

function ToAssets() {
    const navigate = useNavigate();
    useEffect(() => void navigate({ to: '/assets' }), [navigate]);
    return null;
}

defineDashboardExtension({
    navSections: [{ id: 'storefront', title: 'Storefront', icon: StoreIcon, placement: 'top', order: 450 }],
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
            path: '/storefront-assets',
            component: () => <ToAssets />,
            navMenuItem: {
                sectionId: 'storefront',
                id: 'storefront-assets',
                title: 'Assets',
                url: '/assets',
                icon: ImagesIcon,
                order: 10,
                requiresPermission: ['ReadCatalog'],
            },
        },
        {
            path: '/studio/$',
            component: route => <Studio designId={(route.useParams() as { _splat?: string })._splat} />,
        },
    ],
});
