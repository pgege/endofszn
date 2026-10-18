import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, toast } from '@vendure/dashboard';
import { RocketIcon, Undo2Icon } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { deployDocument, deploymentsDocument, rollBackDocument, routingDocument, setLiveDocument, type StudioDeploymentView, type StudioDesign, type StudioVersion } from './operations';

const STATUS: Record<string, { label: string; variant: 'success' | 'destructive' | 'outline' | 'warning' }> = {
    queued: { label: 'Queued', variant: 'outline' },
    building: { label: 'Building', variant: 'warning' },
    ready: { label: 'Ready', variant: 'success' },
    failed: { label: 'Failed', variant: 'destructive' },
    removed: { label: 'Removed', variant: 'outline' },
};

export function useRouting() {
    return useQuery({ queryKey: ['endofszn', 'studioRouting'], queryFn: () => api.query(routingDocument, {}) }).data?.studioRouting;
}

export function PublishDialog({
    open,
    onOpenChange,
    design,
    versions,
    canEdit,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    design: StudioDesign;
    versions: StudioVersion[];
    canEdit: boolean;
}) {
    const queryClient = useQueryClient();
    const routing = useRouting();
    const [chosen, setChosen] = useState<number | null>(null);
    const version = chosen ?? design.headVersion ?? null;
    const deployments =
        useQuery({
            queryKey: ['endofszn', 'studioDeployments', design.id],
            queryFn: () => api.query(deploymentsDocument, { design: design.id, take: 10 }),
            enabled: open,
            refetchInterval: query => (query.state.data?.studioDeployments.some(item => item.status === 'queued' || item.status === 'building') ? 3000 : false),
        }).data?.studioDeployments ?? [];
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDeployments'] });
        void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioRouting'] });
    };
    const failed = (error: unknown) => toast.error(errorMessage(error, 'Something went wrong. Try again.'));
    const deploy = useMutation({
        mutationFn: () => api.mutate(deployDocument, { design: design.id, version }),
        onSuccess: result => {
            toast.success(`Deploying version ${result.deployStudioDesign.version}`);
            refresh();
        },
        onError: failed,
    });
    const setLive = useMutation({
        mutationFn: (deployment: string) => api.mutate(setLiveDocument, { deployment }),
        onSuccess: result => {
            toast.success(`Version ${result.setLiveStudioDeployment.live?.version ?? ''} is live`);
            refresh();
        },
        onError: failed,
    });
    const rollBack = useMutation({
        mutationFn: () => api.mutate(rollBackDocument, {}),
        onSuccess: result => {
            const live = result.rollBackStudioDeployment.live;
            toast.success(live ? `Back to version ${live.version} of ${live.designName}` : 'Back to the standard storefront');
            refresh();
        },
        onError: failed,
    });
    const host = routing?.url ? routing.url.replace(/^https?:\/\//, '') : null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{canEdit ? `Publish ${design.name}` : `Deployments of ${design.name}`}</DialogTitle>
                    <DialogDescription>
                        {routing?.live ? (
                            <>
                                Shoppers see version {routing.live.version} of {routing.live.designName}
                                {routing.url && host ? (
                                    <>
                                        {' '}
                                        at{' '}
                                        <a href={routing.url} target="_blank" rel="noreferrer" className="underline">
                                            {host}
                                        </a>
                                    </>
                                ) : null}
                                .
                            </>
                        ) : (
                            'Shoppers see the standard storefront until a deployment goes live.'
                        )}
                    </DialogDescription>
                </DialogHeader>
                {canEdit && (
                    <div className="space-y-2 rounded-md border p-3">
                        <div className="flex flex-wrap items-end gap-2">
                            <label className="grid gap-1 text-sm font-medium">
                                Version
                                <select
                                    value={version ?? ''}
                                    onChange={event => setChosen(Number(event.target.value))}
                                    className="h-9 min-w-64 rounded-md border bg-background px-2 text-sm font-normal"
                                >
                                    {versions.map(item => (
                                        <option key={item.number} value={item.number}>
                                            v{item.number} · {item.message.slice(0, 60)}
                                            {item.checks ? ` (checks ${item.checks.status})` : ''}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <Button onClick={() => deploy.mutate()} disabled={!version || deploy.isPending}>
                                <RocketIcon /> Deploy
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            A fresh workspace builds every page of the version once its checks, a security scan and the SEO checks pass. Shoppers don't see it until you set it live.
                        </p>
                    </div>
                )}
                <div className="max-h-[50vh] space-y-2 overflow-auto">
                    {deployments.length === 0 && <p className="text-sm text-muted-foreground">This design hasn't been deployed yet.</p>}
                    {deployments.map(item => (
                        <DeploymentRow key={item.id} deployment={item} canEdit={canEdit} busy={setLive.isPending} onSetLive={() => setLive.mutate(item.id)} />
                    ))}
                </div>
                <DialogFooter>
                    {canEdit && routing?.canRollBack && (
                        <Button variant="outline" onClick={() => rollBack.mutate()} disabled={rollBack.isPending}>
                            <Undo2Icon /> Roll back to {routing.previous ? `version ${routing.previous.version} of ${routing.previous.designName}` : 'the standard storefront'}
                        </Button>
                    )}
                    <Button variant="ghost" onClick={() => onOpenChange(false)}>
                        Close
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function DeploymentRow({ deployment, canEdit, busy, onSetLive }: { deployment: StudioDeploymentView; canEdit: boolean; busy: boolean; onSetLive: () => void }) {
    const status = STATUS[deployment.status] ?? STATUS.queued;
    const author = deployment.author.kind === 'assistant' && deployment.author.actingFor ? `${deployment.author.name} for ${deployment.author.actingFor}` : deployment.author.name;
    return (
        <div className="space-y-1 rounded-md border p-3 text-sm" data-deployment={deployment.id}>
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Version {deployment.version}</span>
                <Badge variant={status.variant}>{status.label}</Badge>
                {deployment.live && <Badge variant="success">Live</Badge>}
                {deployment.checks && <Badge variant="outline">Checks {deployment.checks.status}</Badge>}
                <span className="text-xs text-muted-foreground">
                    {author} · {new Date(deployment.createdAt).toLocaleString()}
                </span>
                {canEdit && deployment.status === 'ready' && !deployment.live && (
                    <Button size="sm" className="ml-auto" onClick={onSetLive} disabled={busy}>
                        Set live
                    </Button>
                )}
            </div>
            {deployment.summary && <p>{deployment.summary}</p>}
            {deployment.problems.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-5 text-destructive">
                    {deployment.problems.slice(0, 8).map(problem => (
                        <li key={`${problem.path}:${problem.problem}`}>
                            <span className="font-mono text-xs">{problem.path}</span> {problem.problem}
                        </li>
                    ))}
                </ul>
            )}
            {deployment.warnings.length > 0 && (
                <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                        {deployment.warnings.length} warning{deployment.warnings.length === 1 ? '' : 's'}
                    </summary>
                    <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                        {deployment.warnings.slice(0, 20).map(warning => (
                            <li key={`${warning.path}:${warning.problem}`}>
                                <span className="font-mono">{warning.path}</span> {warning.problem}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {deployment.renderedAt && <p className="text-xs text-muted-foreground">Pages rendered again {new Date(deployment.renderedAt).toLocaleString()}</p>}
        </div>
    );
}
