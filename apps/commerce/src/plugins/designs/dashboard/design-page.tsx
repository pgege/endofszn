import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useNavigate, useRouterState } from '@vendure/dashboard';
import { ArrowLeftIcon, CodeIcon, EyeIcon, GitCompareIcon, MoreHorizontalIcon, RocketIcon, SparklesIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { ChangeRequestPanel } from './change-request-panel';
import { CompareView } from './compare-view';
import { type DesignLiveEvent, parseRevision, type Revision, revisionLabel, revisionRef, useCanEdit, useDesignPreview, useDesignsLive, useInStore, useMyName } from './common';
import { CopyLinkButton, StoreAddress } from './links';
import { type NameAction, NameDialog } from './name-dialog';
import { buildDesignPreviewAgainDocument, type ChangeRequest, type Design, designDocument, designKey, designsKey, type LiveVersion } from './operations';
import { type Device, DeviceToggle, OpenPreviewButton, PreviewPane } from './preview-pane';
import { PublishDialog } from './publish-dialog';
import { VersionPicker } from './version-picker';

const CodeView = lazy(() => import('./code-view'));

type View = 'preview' | 'code' | 'compare';

interface Search {
    at?: string;
    view?: View;
    from?: string;
    to?: string;
}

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
    const navigate = useNavigate();
    const canEdit = useCanEdit();
    const myName = useMyName();
    const search = useRouterState({ select: state => state.location.search }) as unknown as Search;
    const [device, setDevice] = useState<Device>('desktop');
    const [publishing, setPublishing] = useState<number | null>(null);
    const [naming, setNaming] = useState<NameAction | null>(null);
    const [reveal, setReveal] = useState<{ path: string; at: number } | null>(null);

    const latest = design.versions[0];
    const liveHere = live?.artifact.id === design.id ? live.version : null;
    const crOf = (number: number) => design.changeRequests.find(cr => cr.number === number);
    const fromUrl = parseRevision(search.at);
    const selected: Revision | null =
        fromUrl && (fromUrl.kind === 'cr' ? crOf(fromUrl.number) : design.versions.some(version => version.number === fromUrl.number)) ? fromUrl : latest ? { kind: 'version', number: latest.number } : null;
    const view: View = search.view === 'code' && canEdit ? 'code' : search.view === 'compare' ? 'compare' : 'preview';
    const cr = selected?.kind === 'cr' ? crOf(selected.number) : undefined;
    const mine = design.changeRequests.find(item => item.status === 'open' && item.openedBy === myName);

    const go = useCallback((next: Search) => void navigate({ to: `/designs/${design.id}`, search: next } as never), [navigate, design.id]);

    // The assistant knows which design and which version or change request the person is looking at.
    const assistant = useAssistant();
    const shownRevision = selected ? revisionRef(selected) : undefined;
    useEffect(() => {
        assistant.share({ design: { id: design.id, name: design.name }, path: '/', device, selection: null, revision: shownRevision });
        return () => assistant.share(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- share is stable; re-share when what's on screen changes
    }, [design.id, design.name, device, shownRevision]);

    // When the assistant opens or pushes to a change request on this design, the page follows it (unless the person
    // is editing code, which a jump would interrupt).
    const following = useRef(view);
    following.current = view;
    useDesignsLive(
        useCallback(
            (event: DesignLiveEvent) => {
                if (event.design !== design.id || !event.byAssistant || !event.changeRequest || following.current === 'code') return;
                if (event.change === 'change-request-opened' || event.change === 'pushed' || event.change === 'saved') go({ at: `cr/${event.changeRequest}` });
            },
            [design.id, go],
        ),
    );
    const select = (revision: Revision, nextView: View = view === 'compare' ? 'preview' : view) => go({ at: revisionRef(revision), view: nextView === 'preview' ? undefined : nextView });
    const queryClient = useQueryClient();
    const shown = useDesignPreview(design.id, selected, view === 'preview');
    const buildAgain = (revision: Revision) => () =>
        void api.mutate(buildDesignPreviewAgainDocument, { design: design.id, revision: revisionRef(revision) }).then(() => queryClient.invalidateQueries({ queryKey: designsKey }));

    if (!selected) return <Notice back>This design has no versions yet.</Notice>;
    // Compare starts from what's live; when that's what's selected, from the version before it.
    const previous = selected.kind === 'version' ? design.versions.find(version => version.number < selected.number) : undefined;
    const compareFrom =
        parseRevision(search.from) ??
        (liveHere && !(selected.kind === 'version' && selected.number === liveHere)
            ? { kind: 'version' as const, number: liveHere }
            : previous
              ? { kind: 'version' as const, number: previous.number }
              : selected);
    const compareTo = parseRevision(search.to) ?? selected;
    const editable = canEdit && (selected.kind === 'cr' ? cr?.status === 'open' : selected.number === latest?.number);

    return (
        <div className="flex h-full min-h-0 flex-col">
            <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                <Button variant="ghost" size="sm" aria-label="Back to designs" title="Back to designs" onClick={() => void navigate({ to: '/designs' })}>
                    <ArrowLeftIcon /> Designs
                </Button>
                <h1 className="max-w-[16rem] truncate font-semibold">{design.name}</h1>
                <VersionPicker
                    design={design}
                    live={live}
                    selected={selected}
                    canEdit={canEdit}
                    onSelect={revision => select(revision)}
                    onPublish={setPublishing}
                    onCompare={() => go({ at: search.at, view: 'compare', from: revisionRef(compareFrom), to: revisionRef(compareTo) })}
                />
                <div role="group" aria-label="View" className="flex items-center rounded-md border p-0.5">
                    <Button size="sm" variant={view === 'preview' ? 'secondary' : 'ghost'} aria-pressed={view === 'preview'} onClick={() => select(selected, 'preview')}>
                        <EyeIcon /> Preview
                    </Button>
                    {canEdit && (
                        <Button size="sm" variant={view === 'code' ? 'secondary' : 'ghost'} aria-pressed={view === 'code'} onClick={() => select(selected, 'code')}>
                            <CodeIcon /> Code
                        </Button>
                    )}
                    <Button size="sm" variant={view === 'compare' ? 'secondary' : 'ghost'} aria-pressed={view === 'compare'} onClick={() => go({ at: search.at, view: 'compare', from: revisionRef(compareFrom), to: revisionRef(compareTo) })}>
                        <GitCompareIcon /> Compare
                    </Button>
                </div>
                {view === 'preview' && <DeviceToggle device={device} onChange={setDevice} />}
                {view === 'preview' && <OpenPreviewButton url={shown.preview?.url ?? null} />}
                {view === 'preview' && <CopyLinkButton url={shown.preview?.url ?? null} what="Preview link" />}
                <div className="ml-auto flex items-center gap-1">
                    {assistant.available && (
                        <Button size="sm" variant="outline" onClick={assistant.toggle} aria-expanded={assistant.open}>
                            <SparklesIcon /> Edit with the assistant
                        </Button>
                    )}
                    {canEdit && selected.kind === 'version' && (
                        <Button size="sm" variant={selected.number === liveHere ? 'outline' : 'default'} onClick={() => setPublishing(selected.number)}>
                            <RocketIcon /> {selected.number === liveHere ? 'Live' : liveHere && selected.number < liveHere ? 'Roll back to this version' : 'Publish'}
                        </Button>
                    )}
                    {canEdit && (
                        <DropdownMenu>
                            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Design actions" />}>
                                <MoreHorizontalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                                <DropdownMenuItem onClick={() => setNaming({ kind: 'rename', design })}>Rename</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setNaming({ kind: 'duplicate', design })}>Duplicate</DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </header>

            {view !== 'compare' && <Banner design={design} selected={selected} cr={cr} liveHere={liveHere} myName={myName} />}
            {view !== 'compare' && selected.kind === 'version' && mine && canEdit && (
                <div className="flex flex-wrap items-center gap-2 border-b bg-muted/50 px-3 py-1.5 text-sm">
                    <span>
                        You have an open draft: <span className="font-medium">#{mine.number} {mine.title}</span>
                    </span>
                    <Button size="sm" variant="outline" className="ml-auto" onClick={() => select({ kind: 'cr', number: mine.number })}>
                        Continue where you left off
                    </Button>
                </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                {view === 'compare' ? (
                    <div className="min-h-0 min-w-0 flex-1">
                        <CompareView design={design} from={compareFrom} to={compareTo} onChange={(from, to) => go({ at: search.at, view: 'compare', from: revisionRef(from), to: revisionRef(to) })} />
                    </div>
                ) : (
                    <>
                        <div className="min-h-0 min-w-0 flex-1">
                            {view === 'code' ? (
                                <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading the editor…</p>}>
                                    <CodeView
                                        designId={design.id}
                                        revision={selected}
                                        editable={editable}
                                        readOnlyReason={
                                            selected.kind === 'cr'
                                                ? `This draft is ${cr?.status ?? 'not open'}, so it can't be edited. Reopen it to keep working on it.`
                                                : `This is an older version. Open the latest version (${latest?.number}) to make changes.`
                                        }
                                        reveal={reveal}
                                        onSaved={(number, opened) => opened && select({ kind: 'cr', number }, 'code')}
                                    />
                                </Suspense>
                            ) : (
                                <PreviewPane preview={shown.preview} lastGood={shown.lastGood} device={device} title={`Preview of ${design.name}`} label={selected ? revisionLabel(selected) : 'the design'} onBuildAgain={canEdit ? buildAgain(selected) : undefined} />
                            )}
                        </div>
                        {cr && view === 'preview' && (
                            <ChangeRequestPanel
                                design={design}
                                cr={cr}
                                canEdit={canEdit}
                                onMerged={version => select({ kind: 'version', number: version }, 'preview')}
                                onOpenFile={path => {
                                    setReveal({ path, at: Date.now() });
                                    select(selected, 'code');
                                }}
                            />
                        )}
                    </>
                )}
            </div>

            <PublishDialog design={design} version={publishing} live={live} onClose={() => setPublishing(null)} />
            <NameDialog action={naming} onClose={() => setNaming(null)} />
        </div>
    );
}

/** Always says what the page shows, and whether shoppers see it. */
function Banner({ design, selected, cr, liveHere, myName }: { design: Design; selected: Revision; cr: ChangeRequest | undefined; liveHere: number | null; myName: string }) {
    if (selected.kind === 'cr') {
        const yours = cr?.openedBy === myName;
        const state = cr?.status === 'merged' ? ` · merged as version ${cr.mergedVersion}` : cr?.status === 'closed' ? ' · closed' : '';
        return (
            <div className="border-b bg-blue-50 px-3 py-1.5 text-sm dark:bg-blue-950">
                <span className="font-medium">{yours ? `Your edits (draft ${selected.number})` : `Draft ${selected.number} preview`}</span>
                {cr ? `: ${cr.title}` : ''}
                {state}
                <span className="text-muted-foreground"> · Shoppers don't see this until it's merged and published.</span>
            </div>
        );
    }
    const version = design.versions.find(item => item.number === selected.number);
    const isLive = selected.number === liveHere;
    const isLatest = selected.number === design.versions[0]?.number;
    return (
        <div className={`border-b px-3 py-1.5 text-sm ${isLive ? 'bg-green-50 dark:bg-green-950' : 'bg-amber-50 dark:bg-amber-950'}`}>
            <span className="font-medium">{isLive ? `Live · Version ${selected.number}` : `Version ${selected.number} (not live)`}</span>
            {version ? `: ${version.title}` : ''}
            <span className="text-muted-foreground">
                {isLive ? ' · This is what shoppers see at ' : isLatest ? ' · The latest version.' : ''}
            </span>
            {isLive && <StoreAddress />}
            <span className="text-muted-foreground">{version ? ` By ${version.author}.` : ''}</span>
        </div>
    );
}
