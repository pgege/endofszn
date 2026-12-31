import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { parse } from 'graphql';
import {
    api,
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    toast,
    useNavigate,
} from '@vendure/dashboard';
import { GitPullRequestIcon, MoreHorizontalIcon, PlusIcon, RocketIcon, TriangleAlertIcon } from 'lucide-react';
import { useState } from 'react';
import { formatDate, plural, timeAgo, useCanEdit, useDesignsLive, useInStore } from './common';
import { StoreAddress } from './links';
import { type NameAction, NameDialog } from './name-dialog';
import { type DesignSummary, designsDocument, designsKey } from './operations';

type Live = NonNullable<Awaited<ReturnType<typeof loadDesigns>>['liveVersion']>;

const loadDesigns = () => api.query(designsDocument, {});

/** Online store > Designs: what's live on top, the other designs below, like a themes page. */
export function DesignsPage() {
    const inStore = useInStore();
    const canEdit = useCanEdit();
    const [naming, setNaming] = useState<NameAction | null>(null);
    useDesignsLive();
    const { data, isPending, isError, refetch } = useQuery({ queryKey: [...designsKey, 'list'], enabled: inStore, queryFn: loadDesigns });

    const designs = data?.artifacts ?? [];
    const live = data?.liveVersion ?? null;
    const liveDesign = live ? designs.find(design => design.id === live.artifact.id) : undefined;
    const others = designs.filter(design => design.id !== liveDesign?.id);

    return (
        <Page pageId="endofszn-designs">
            <PageTitle>Designs</PageTitle>
            <PageLayout>
                <PageBlock column="main" blockId="designs">
                    {!inStore ? (
                        <p className="text-sm text-muted-foreground">Choose a store to see its storefront designs.</p>
                    ) : isPending ? (
                        <p className="text-sm text-muted-foreground">Loading designs…</p>
                    ) : isError ? (
                        <div className="space-y-2">
                            <p className="text-sm text-muted-foreground">We couldn't load your designs.</p>
                            <Button variant="outline" size="sm" onClick={() => void refetch()}>
                                Try again
                            </Button>
                        </div>
                    ) : (
                        <div className="space-y-8">
                            <LiveCard live={live} design={liveDesign} canEdit={canEdit} onName={setNaming} />
                            {canEdit && <AutoPublish />}
                            <section className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <h2 className="text-base font-semibold">{liveDesign ? 'Other designs' : 'Your designs'}</h2>
                                        <p className="text-sm text-muted-foreground">Work on a design without changing what shoppers see, then publish a version when it's ready.</p>
                                    </div>
                                    {canEdit && (
                                        <Button onClick={() => setNaming({ kind: 'create' })}>
                                            <PlusIcon /> New design
                                        </Button>
                                    )}
                                </div>
                                {others.length === 0 ? (
                                    <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                                        {designs.length === 0
                                            ? canEdit
                                                ? 'No designs yet. Create one from the storefront template, then change it yourself or with the assistant.'
                                                : "The store's owners haven't started a design yet."
                                            : 'No other designs. Duplicate the live one to try something new without touching it.'}
                                    </p>
                                ) : (
                                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                        {others.map(design => (
                                            <DesignCard key={design.id} design={design} designs={designs} canEdit={canEdit} onName={setNaming} />
                                        ))}
                                    </div>
                                )}
                            </section>
                        </div>
                    )}
                    <NameDialog action={naming} onClose={() => setNaming(null)} />
                </PageBlock>
            </PageLayout>
        </Page>
    );
}

interface DesignSettings {
    artifactSettings: { autoPublish: boolean };
}

const SETTINGS = parse(/* GraphQL */ `
    query EndofsznDesignSettings {
        artifactSettings { autoPublish }
    }
`) as TypedDocumentNode<DesignSettings, Record<string, never>>;

const UPDATE_SETTINGS = parse(/* GraphQL */ `
    mutation EndofsznUpdateDesignSettings($autoPublish: Boolean!) {
        updateArtifactSettings(autoPublish: $autoPublish) { autoPublish }
    }
`) as TypedDocumentNode<{ updateArtifactSettings: { autoPublish: boolean } }, { autoPublish: boolean }>;

/** Auto-publish (off by default): a merged version of the live design goes live by itself when every check passes. */
function AutoPublish() {
    const queryClient = useQueryClient();
    const { data } = useQuery({ queryKey: [...designsKey, 'settings'], queryFn: () => api.query(SETTINGS, {}) });
    const update = useMutation({
        mutationFn: (autoPublish: boolean) => api.mutate(UPDATE_SETTINGS, { autoPublish }),
        onSuccess: result => {
            toast.success(result.updateArtifactSettings.autoPublish ? 'New versions of the live design will publish themselves when every check passes' : 'New versions wait for you to publish them');
            void queryClient.invalidateQueries({ queryKey: [...designsKey, 'settings'] });
        },
        onError: error => toast.error(error instanceof Error ? error.message : "That setting couldn't be saved"),
    });
    const on = data?.artifactSettings.autoPublish ?? false;
    return (
        <label className="flex items-start gap-3 rounded-lg border p-4 text-sm">
            <input type="checkbox" className="mt-0.5 size-4" checked={on} disabled={!data || update.isPending} onChange={event => update.mutate(event.target.checked)} />
            <span>
                <span className="font-medium">Publish new versions automatically</span>
                <span className="block text-muted-foreground">
                    When a change to the live design is merged and every check passes, it goes live without you pressing Publish. A version with a failed check always waits for you.
                </span>
            </span>
        </label>
    );
}

function LiveCard({ live, design, canEdit, onName }: { live: Live | null; design: DesignSummary | undefined; canEdit: boolean; onName: (action: NameAction) => void }) {
    const navigate = useNavigate();
    if (!live) {
        return (
            <Card>
                <CardHeader>
                    <CardDescription>Live on your storefront</CardDescription>
                    <CardTitle>Nothing published yet</CardTitle>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground">
                        Shoppers see the standard storefront in your brand at <StoreAddress className="text-foreground" /> until you publish a version of a design. Once one is live, that's all they see.
                    </p>
                </CardContent>
            </Card>
        );
    }
    const openRequests = design?.changeRequests.length ?? 0;
    const newer = (design?.versions ?? []).filter(version => version.number > live.version);
    const liveTitle = design?.versions.find(version => version.number === live.version)?.title;
    return (
        <Card className="border-primary/40">
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                        <CardDescription className="flex items-center gap-2">
                            <Badge variant="success">Live</Badge> on your storefront
                        </CardDescription>
                        <CardTitle className="text-xl">{live.artifact.name}</CardTitle>
                        <p className="text-sm">
                            Version {live.version}
                            {liveTitle ? ` · ${liveTitle}` : ''}
                        </p>
                        <p className="text-sm text-muted-foreground">
                            Published {formatDate(live.setAt)} by {live.setBy}
                        </p>
                        <StoreAddress className="text-sm" />
                    </div>
                    <div className="flex gap-2">
                        <Button variant="outline" onClick={() => void navigate({ to: `/designs/${live.artifact.id}`, search: { at: `v${live.version}` } } as never)}>
                            View live version
                        </Button>
                        <Button onClick={() => void navigate({ to: `/designs/${live.artifact.id}` })}>{canEdit ? 'Open design' : 'View design'}</Button>
                        {canEdit && design && <DesignMenu design={design} onName={onName} />}
                    </div>
                </div>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                {live.overrides.length > 0 && (
                    <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                        <TriangleAlertIcon className="size-4" /> Published past failed checks: {live.overrides.join(', ')}
                    </span>
                )}
                <span className="flex items-center gap-1.5 text-muted-foreground">
                    <GitPullRequestIcon className="size-4" /> {openRequests ? `${plural(openRequests, 'open change request')}` : 'No open change requests'}
                </span>
                {newer.length > 0 && (
                    <span className="flex items-center gap-1.5">
                        <RocketIcon className="size-4" /> {newer.length === 1 ? `Version ${newer[0].number} is` : `${newer.length} newer versions are`} ready to publish
                    </span>
                )}
            </CardContent>
        </Card>
    );
}

function DesignCard({ design, designs, canEdit, onName }: { design: DesignSummary; designs: DesignSummary[]; canEdit: boolean; onName: (action: NameAction) => void }) {
    const navigate = useNavigate();
    const latest = design.versions[0];
    const parent = design.parentId ? designs.find(item => item.id === design.parentId) : undefined;
    const open = () => void navigate({ to: `/designs/${design.id}` });
    return (
        <Card className="cursor-pointer transition-colors hover:border-primary/50" onClick={open}>
            <CardHeader>
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                        <CardTitle className="truncate">{design.name}</CardTitle>
                        <CardDescription className="truncate">{latest ? `Version ${latest.number} · ${latest.title}` : 'No versions yet'}</CardDescription>
                    </div>
                    {canEdit && <DesignMenu design={design} onName={onName} />}
                </div>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
                {latest && <p>Updated {timeAgo(latest.createdAt)} by {latest.author}</p>}
                <p>{design.changeRequests.length ? plural(design.changeRequests.length, 'open change request') : 'No open change requests'}</p>
                {parent && <p>Copied from {parent.name}</p>}
            </CardContent>
        </Card>
    );
}

function DesignMenu({ design, onName }: { design: DesignSummary; onName: (action: NameAction) => void }) {
    return (
        <div onClick={event => event.stopPropagation()}>
            <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Actions for ${design.name}`} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onName({ kind: 'rename', design })}>Rename</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onName({ kind: 'duplicate', design })}>Duplicate</DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );
}
