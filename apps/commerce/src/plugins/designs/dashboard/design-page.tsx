import { useQuery } from '@tanstack/react-query';
import { api, Button, useNavigate } from '@vendure/dashboard';
import { ArrowLeftIcon } from 'lucide-react';
import { useDesignsLive, useInStore } from './common';
import { FloatingLayout } from './layout-floating';
import { type Design, designDocument, designKey, type LiveVersion } from './operations';
import { useWorkspaceModel } from './workspace-model';

/** One design: its versions and change requests, previewed, compared, edited and published. */
export function DesignPage({ id }: { id: string }) {
    const inStore = useInStore();
    useDesignsLive();
    const { data, isPending, isError, refetch } = useQuery({ queryKey: [...designKey(id), 'page'], enabled: inStore, queryFn: () => api.query(designDocument, { id }) });

    if (!inStore) return <Notice>Choose a store to see its storefront designs.</Notice>;
    if (isPending) return <Notice>Opening the design…</Notice>;
    if (isError)
        return (
            <Notice>
                We couldn't open this design.{' '}
                <button type="button" className="underline" onClick={() => void refetch()}>
                    Try again
                </button>
            </Notice>
        );
    if (!data?.artifact) return <Notice back>This design isn't in this store.</Notice>;
    if (!data.artifact.versions.length) return <Notice back>This design has no versions yet.</Notice>;
    return <DesignWorkspace key={data.artifact.id} design={data.artifact} live={data.liveVersion ?? null} />;
}

function Notice({ children, back }: { children: React.ReactNode; back?: boolean }) {
    const navigate = useNavigate();
    return (
        <div className="mx-auto max-w-xl space-y-3 p-8 text-sm text-muted-foreground">
            <p>{children}</p>
            {back && (
                <Button variant="outline" size="sm" onClick={() => void navigate({ to: '/designs' })}>
                    <ArrowLeftIcon /> All designs
                </Button>
            )}
        </div>
    );
}

function DesignWorkspace({ design, live }: { design: Design; live: LiveVersion | null }) {
    return <FloatingLayout model={useWorkspaceModel(design, live)} />;
}
