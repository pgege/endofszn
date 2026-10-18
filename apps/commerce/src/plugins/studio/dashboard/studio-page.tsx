import type { PendingReference } from '@pgege/kaboo-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    api,
    Badge,
    Button,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    Input,
    Label,
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
    Tabs,
    TabsList,
    TabsTrigger,
    toast,
    useAuth,
    useChannel,
    useNavigate,
    usePermissions,
} from '@vendure/dashboard';
import { ChevronDownIcon, ExternalLinkIcon, HistoryIcon, MonitorIcon, MousePointerClickIcon, PencilIcon, PlusIcon, RocketIcon, SmartphoneIcon, MoreHorizontalIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { storeNameOf } from '../../assistant/dashboard/approval-card';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { BUILDER_RUNTIME_URL } from './builder-chat';
import { ChecksTab } from './checks-tab';
import { type ContentSchema, ContentTab } from './content-tab';
import {
    archiveDesignDocument,
    createDocument,
    designsDocument,
    duplicateDocument,
    previewDocument,
    renameDocument,
    restoreDocument,
    type SaveResult,
    type StudioDesign,
    versionsDocument,
    warmDocument,
} from './operations';
import { type Device, type PreviewHandle, PreviewFrame, type PreviewSelection } from './preview-frame';
import { PublishDialog, useRouting } from './publish-dialog';

const BuilderChat = lazy(() => import('./builder-chat'));
const CodeTab = lazy(() => import('./code-tab'));

const DEFAULT_CHANNEL_CODE = '__default_channel__';
const WARM_EVERY_MS = 10 * 60_000;
const PAGES = [
    { label: 'Home', path: '/' },
    { label: 'All products', path: '/collections/all' },
    { label: 'Cart', path: '/cart' },
];

function useBuilderThread(owner: string | undefined, channelToken: string, designId: string) {
    const prefix = owner ? `${owner}:studio:${designId}:` : '';
    const [chosen, setChosen] = useState<string | null>(null);
    const [fallback] = useState(() => `${prefix}${crypto.randomUUID()}`);
    const { data, isFetched } = useQuery({
        queryKey: ['endofszn', 'builderThreads', prefix],
        enabled: !!owner && !!channelToken,
        queryFn: async () => {
            const response = await fetch(`${BUILDER_RUNTIME_URL}/threads?agentId=builder`, { headers: { 'vendure-token': channelToken } });
            if (!response.ok) return [];
            const body = (await response.json()) as { threads?: Array<{ id: string; updatedAt: string; archived?: boolean }> };
            return (body.threads ?? []).filter(thread => thread.id.startsWith(prefix) && !thread.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        },
        staleTime: 30_000,
    });
    const threadId = chosen ?? data?.[0]?.id ?? fallback;
    return { threadId, ready: isFetched, startNew: () => setChosen(`${prefix}${crypto.randomUUID()}`) };
}

export default function StudioPage({ designId }: { designId?: string }) {
    const navigate = useNavigate();
    const { activeChannel } = useChannel();
    const { hasPermissions } = usePermissions();
    const canEdit = hasPermissions(['ManageStore']);
    const inStore = !!activeChannel && activeChannel.code !== DEFAULT_CHANNEL_CODE;
    const designsQuery = useQuery({
        queryKey: ['endofszn', 'studioDesigns', activeChannel?.id],
        enabled: inStore,
        queryFn: () => api.query(designsDocument, {}),
    });
    const designs = designsQuery.data?.studioDesigns ?? [];
    const design = designs.find(item => item.id === designId) ?? (designId ? undefined : designs[0]);

    useEffect(() => {
        if (!designId && designs[0]) void navigate({ to: `/studio/${designs[0].id}` });
    }, [designId, designs[0]?.id]);

    if (!inStore) return <p className="p-8 text-sm text-muted-foreground">Choose a store to open its Storefront studio.</p>;
    if (designsQuery.isPending) return <p className="p-8 text-sm text-muted-foreground">Opening the studio…</p>;
    if (!design) return <EmptyStudio canEdit={canEdit} missing={!!designId} />;
    return <StudioWorkspace key={design.id} design={design} designs={designs} canEdit={canEdit} />;
}

function EmptyStudio({ canEdit, missing }: { canEdit: boolean; missing: boolean }) {
    const [creating, setCreating] = useState(false);
    return (
        <div className="mx-auto max-w-lg space-y-3 p-10 text-center">
            <h1 className="text-xl font-semibold">{missing ? "This design isn't in this store" : 'Build your storefront'}</h1>
            <p className="text-sm text-muted-foreground">
                {canEdit
                    ? 'Start a design from the storefront template, then tell the builder what you want. It writes the code, and you watch the preview change.'
                    : "The store's owners haven't started a design yet."}
            </p>
            {canEdit && (
                <Button onClick={() => setCreating(true)}>
                    <PlusIcon /> Start a design
                </Button>
            )}
            <NameDialog open={creating} title="Start a design" action="Start" initial="Main site" onClose={() => setCreating(false)} kind="create" />
        </div>
    );
}

function NameDialog({ open, title, action, initial, onClose, kind, designId }: { open: boolean; title: string; action: string; initial: string; onClose: () => void; kind: 'create' | 'rename' | 'duplicate'; designId?: string }) {
    const [name, setName] = useState(initial);
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    useEffect(() => setName(initial), [initial, open]);
    const run = useMutation({
        mutationFn: async () => {
            if (kind === 'create') return (await api.mutate(createDocument, { name })).createStudioDesign.id;
            if (kind === 'duplicate') return (await api.mutate(duplicateDocument, { id: designId!, name })).duplicateStudioDesign.id;
            return (await api.mutate(renameDocument, { id: designId!, name })).renameStudioDesign.id;
        },
        onSuccess: id => {
            void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesigns'] });
            onClose();
            if (kind !== 'rename') void navigate({ to: `/studio/${id}` });
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });
    return (
        <AlertDialog open={open} onOpenChange={next => !next && onClose()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    <AlertDialogDescription>{kind === 'create' ? 'It starts from the latest storefront template with your store’s brand.' : kind === 'duplicate' ? 'The copy starts from this design’s draft.' : 'Only your team sees design names.'}</AlertDialogDescription>
                </AlertDialogHeader>
                <div className="space-y-2">
                    <Label htmlFor="studio-design-name">Name</Label>
                    <Input id="studio-design-name" value={name} maxLength={80} onChange={event => setName(event.target.value)} />
                </div>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction disabled={!name.trim() || run.isPending} onClick={() => run.mutate()}>
                        {run.isPending ? 'Working…' : action}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

interface WorkspaceProps {
    design: StudioDesign;
    designs: StudioDesign[];
    canEdit: boolean;
}

function StudioWorkspace({ design, designs, canEdit }: WorkspaceProps) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { user } = useAuth();
    const { activeChannel } = useChannel();
    const owner = user ? `admin:${user.id}` : undefined;
    const channelToken = activeChannel?.token ?? '';
    const storeName = storeNameOf(activeChannel) ?? '';
    const thread = useBuilderThread(owner, channelToken, design.id);
    const [pinned, setPinned] = useState<number | null>(null);
    const [comparing, setComparing] = useState<number | null>(null);
    const [device, setDevice] = useState<Device>('desktop');
    const [path, setPath] = useState('/');
    const [editing, setEditing] = useState(false);
    const [selecting, setSelecting] = useState(false);
    const [tab, setTab] = useState<'content' | 'code' | 'checks'>('content');
    const [schema, setSchema] = useState<ContentSchema | null>(null);
    const [selection, setSelection] = useState<PreviewSelection | null>(null);
    const [references, setReferences] = useState<PendingReference[]>([]);
    const [running, setRunning] = useState(false);
    const [elsewhere, setElsewhere] = useState<number>(0);
    const [session, setSession] = useState<string>('');
    const [errors, setErrors] = useState<string[]>([]);
    const [focus, setFocus] = useState<{ field: string; at: number } | null>(null);
    const [edit, setEdit] = useState<{ path: string; value: unknown; at: number } | null>(null);
    const [pick, setPick] = useState<{ field: string; at: number } | null>(null);
    const [reveal, setReveal] = useState<{ path: string; line: number; at: number } | null>(null);
    const [dialog, setDialog] = useState<'rename' | 'duplicate' | 'archive' | 'create' | null>(null);
    const [restoring, setRestoring] = useState<number | null>(null);
    const [publishing, setPublishing] = useState(false);
    const routing = useRouting();
    const send = useRef<(text: string) => void>(() => undefined);
    const frame = useRef<PreviewHandle>(null);
    const warmed = useRef<Record<string, number>>({});

    const versions = useQuery({ queryKey: ['endofszn', 'studioDesignVersions', design.id], queryFn: () => api.query(versionsDocument, { design: design.id, take: 30 }) }).data?.studioDesignVersions ?? [];
    const newest = useRef<number | null>(null);
    useEffect(() => {
        const top = versions[0];
        if (!top) return;
        if (newest.current !== null && top.number > newest.current && top.author.kind === 'builder') toast.success(`Version ${top.number}: ${top.message}`);
        newest.current = Math.max(newest.current ?? 0, top.number);
    }, [versions[0]?.number]);
    const preview = useQuery({
        queryKey: ['endofszn', 'studioDesignPreview', design.id, pinned],
        queryFn: () => api.query(previewDocument, { design: design.id, version: pinned }),
        staleTime: 3 * 60 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    }).data?.studioDesignPreview;
    const comparePreview = useQuery({
        queryKey: ['endofszn', 'studioDesignPreview', design.id, comparing],
        enabled: comparing !== null,
        queryFn: () => api.query(previewDocument, { design: design.id, version: comparing }),
        staleTime: 3 * 60 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    }).data?.studioDesignPreview;

    useEffect(() => {
        const onLive = (event: Event) => {
            const detail = (event as CustomEvent<{ type: string; data: { design?: string; status?: string; version?: number; actor?: { kind?: string; name?: string } } }>).detail;
            if (detail.type === 'studio.routing' || detail.type === 'studio.deployment') {
                void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioRouting'] });
                void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDeployments'] });
            }
            if (detail.data.design !== design.id) return;
            if (detail.type === 'studio.deployment' && detail.data.status === 'ready') toast.success(`Version ${detail.data.version} is deployed and ready to go live`);
            if (detail.type === 'studio.deployment' && detail.data.status === 'failed') toast.error(`Deploying version ${detail.data.version} failed. Open Publish to see why.`);
            if (detail.type === 'design.updated') {
                void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesignVersions', design.id] });
                void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesigns'] });
            }
            if (detail.type === 'studio.draft' && detail.data.actor?.kind === 'builder') setElsewhere(Date.now());
        };
        window.addEventListener('endofszn:live', onLive);
        return () => window.removeEventListener('endofszn:live', onLive);
    }, [design.id, queryClient]);

    useEffect(() => {
        if (running) return;
        void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesignVersions', design.id] });
        void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesigns'] });
    }, [running]);

    const warm = useCallback(
        (purpose: 'chat' | 'code') => {
            if (!canEdit || Date.now() - (warmed.current[purpose] ?? 0) < WARM_EVERY_MS) return;
            warmed.current[purpose] = Date.now();
            void api.mutate(warmDocument, { design: design.id, for: purpose }).catch(() => undefined);
        },
        [canEdit, design.id],
    );

    const builderElsewhere = !running && Date.now() - elsewhere < 60_000;
    const busy = running || builderElsewhere;
    const pinnedVersion = versions.find(version => version.number === pinned);

    const askBuilder = (text: string) => {
        send.current(text);
        toast.success('Sent to the builder');
    };

    const onSelect = (picked: PreviewSelection) => {
        setSelection(picked);
        setSelecting(false);
    };

    const sourceOf = (source: string) => {
        const [file, line] = source.split(':');
        return { file, line: Number(line) || 1 };
    };

    const archive = useMutation({
        mutationFn: () => api.mutate(archiveDesignDocument, { id: design.id }),
        onSuccess: () => {
            toast.success(`${design.name} archived`);
            void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesigns'] });
            void navigate({ to: '/studio' });
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });

    const restore = useMutation({
        mutationFn: (version: number) => api.mutate(restoreDocument, { design: design.id, version }),
        onSuccess: result => {
            toast.success(`Restored as version ${result.restoreStudioDesignVersion.number}`);
            setPinned(null);
            setRestoring(null);
            void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesignVersions', design.id] });
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });

    const previewUrl = useMemo(() => {
        if (!preview?.url) return null;
        const base = preview.url.replace(/\/$/, '');
        return `${base}${path === '/' ? '/' : path}`;
    }, [preview?.url]);

    const onSaved = useCallback((result: SaveResult) => {
        if (result.version) void queryClient.invalidateQueries({ queryKey: ['endofszn', 'studioDesignVersions', design.id] });
    }, [design.id, queryClient]);

    return (
        <div className="flex h-[calc(100svh-4rem)] min-h-0 flex-col">
            <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" className="font-semibold" />}>
                        {design.name}
                        <ChevronDownIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-72">
                        <DropdownMenuGroup>
                            <DropdownMenuLabel>Designs in {storeName}</DropdownMenuLabel>
                        </DropdownMenuGroup>
                        <DropdownMenuRadioGroup value={design.id} onValueChange={value => void navigate({ to: `/studio/${String(value)}` })}>
                            {designs.map(item => (
                                <DropdownMenuRadioItem key={item.id} value={item.id}>
                                    <span className="truncate">{item.name}</span>
                                    {item.status === 'scratch' && <Badge variant="outline">Variation</Badge>}
                                    {routing?.live?.design === item.id && <Badge variant="success">Live</Badge>}
                                </DropdownMenuRadioItem>
                            ))}
                        </DropdownMenuRadioGroup>
                        {canEdit && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setDialog('create')}>
                                    <PlusIcon /> New design
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                        <HistoryIcon /> {pinned ? `Version ${pinned}` : `Draft${design.headVersion ? ` · v${design.headVersion}` : ''}`}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="max-h-[70vh] w-96 overflow-auto">
                        <DropdownMenuGroup>
                            <DropdownMenuLabel>Versions</DropdownMenuLabel>
                        </DropdownMenuGroup>
                        <DropdownMenuItem onClick={() => setPinned(null)}>The draft, as it is now</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {versions.map(version => (
                            <div key={version.number} className="space-y-1 rounded px-2 py-1.5 text-sm hover:bg-muted">
                                <div className="flex items-center gap-2">
                                    <span className="font-medium">v{version.number}</span>
                                    <span className="truncate">{version.message}</span>
                                    {version.checks && <Badge variant={version.checks.status === 'passed' ? 'success' : version.checks.status === 'failed' ? 'destructive' : 'outline'}>{version.checks.status}</Badge>}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {version.author.kind === 'builder' ? `Builder${version.author.actingFor ? ` for ${version.author.actingFor}` : ''}` : version.author.name} · {new Date(version.createdAt).toLocaleString()}
                                </p>
                                <div className="flex gap-1">
                                    <Button size="sm" variant="ghost" onClick={() => setPinned(version.number)}>
                                        Preview
                                    </Button>
                                    <Button size="sm" variant="ghost" onClick={() => setComparing(version.number)}>
                                        Compare
                                    </Button>
                                    {canEdit && (
                                        <Button size="sm" variant="ghost" onClick={() => setRestoring(version.number)}>
                                            Restore
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </DropdownMenuContent>
                </DropdownMenu>
                {routing?.live?.design === design.id && <Badge variant="success">Live · v{routing.live.version}</Badge>}
                {session === 'waiting' && <Badge variant="warning">Waiting for a free workspace…</Badge>}
                {session === 'starting' && <Badge variant="outline">Starting the workspace…</Badge>}
                <div className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant={canEdit ? 'default' : 'outline'} onClick={() => setPublishing(true)}>
                        <RocketIcon /> {canEdit ? 'Publish' : 'Deployments'}
                    </Button>
                    {canEdit && (
                        <DropdownMenu>
                            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Design actions" />}>
                                <MoreHorizontalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-48">
                                <DropdownMenuItem onClick={() => setDialog('rename')}>Rename</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setDialog('duplicate')}>Duplicate</DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setPublishing(true)}>Set live or roll back…</DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setDialog('archive')}>Archive</DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </header>
            <PublishDialog open={publishing} onOpenChange={setPublishing} design={design} versions={versions} canEdit={canEdit} />
            {(pinned !== null || builderElsewhere || design.flags.length > 0) && (
                <div className="space-y-1 border-b bg-amber-50 px-3 py-1.5 text-sm dark:bg-amber-950">
                    {pinned !== null && (
                        <p>
                            You're looking at version {pinned}
                            {pinnedVersion ? ` (${pinnedVersion.message})` : ''}.{' '}
                            <button type="button" className="underline" onClick={() => setPinned(null)}>
                                Back to the draft
                            </button>
                        </p>
                    )}
                    {builderElsewhere && <p>The builder is working on this design from another chat, so saving code waits until it finishes.</p>}
                    {design.flags.map(flag => (
                        <p key={flag.kind}>{flag.message}</p>
                    ))}
                </div>
            )}
            <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
                <ResizablePanel defaultSize="34" minSize={300}>
                    <div className="h-full" onFocusCapture={() => warm('chat')}>
                        {canEdit ? (
                            thread.ready && owner ? (
                                <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading the builder…</p>}>
                                    <BuilderChat
                                        threadId={thread.threadId}
                                        designId={design.id}
                                        designName={design.name}
                                        channelToken={channelToken}
                                        storeName={storeName}
                                        storeCode={activeChannel?.code ?? ''}
                                        firstName={user?.firstName}
                                        previewPath={path}
                                        selection={selection ? { source: selection.source, text: selection.text } : null}
                                        references={references}
                                        onReferencesTaken={() => setReferences([])}
                                        onRunning={setRunning}
                                        onSendReady={next => (send.current = next)}
                                        navigate={to => void navigate({ to })}
                                    />
                                </Suspense>
                            ) : (
                                <p className="p-4 text-sm text-muted-foreground">Loading the builder…</p>
                            )
                        ) : (
                            <p className="p-6 text-sm text-muted-foreground">Only the store's owners use the builder. You can look at the preview, the versions, the content and the checks.</p>
                        )}
                    </div>
                </ResizablePanel>
                <ResizableHandle withHandle />
                <ResizablePanel minSize={420}>
                    <ResizablePanelGroup orientation="vertical">
                        <ResizablePanel defaultSize="58" minSize={240}>
                            <div className="flex h-full flex-col">
                                <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1">
                                    <Button variant={device === 'desktop' ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Desktop" onClick={() => setDevice('desktop')}>
                                        <MonitorIcon />
                                    </Button>
                                    <Button variant={device === 'phone' ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Phone" onClick={() => setDevice('phone')}>
                                        <SmartphoneIcon />
                                    </Button>
                                    <DropdownMenu>
                                        <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="font-mono text-xs" />}>
                                            {path}
                                            <ChevronDownIcon />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="start">
                                            {PAGES.map(page => (
                                                <DropdownMenuItem key={page.path} onClick={() => frame.current?.post('navigate', { path: page.path })}>
                                                    {page.label}
                                                </DropdownMenuItem>
                                            ))}
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                    {preview?.url && (
                                        <Button variant="ghost" size="icon-sm" aria-label="Open the preview in a new tab" onClick={() => window.open(`${preview.url.replace(/\/$/, '')}${path}`, '_blank', 'noopener')}>
                                            <ExternalLinkIcon />
                                        </Button>
                                    )}
                                    <div className="ml-auto flex items-center gap-1">
                                        {errors.length > 0 && (
                                            <Button variant="ghost" size="sm" className="text-destructive" onClick={() => canEdit && askBuilder(`The preview shows errors. Fix them:\n${errors.map(line => `- ${line}`).join('\n')}`)}>
                                                {errors.length} error{errors.length === 1 ? '' : 's'}
                                                {canEdit ? ' · Fix' : ''}
                                            </Button>
                                        )}
                                        <Button variant={selecting ? 'secondary' : 'ghost'} size="sm" disabled={pinned !== null} onClick={() => setSelecting(value => !value)}>
                                            <MousePointerClickIcon /> Select
                                        </Button>
                                        <Button variant={editing ? 'secondary' : 'ghost'} size="sm" disabled={!canEdit || pinned !== null} onClick={() => setEditing(value => !value)}>
                                            <PencilIcon /> Edit
                                        </Button>
                                    </div>
                                </div>
                                {selection && (
                                    <div className="flex flex-wrap items-center gap-2 border-b bg-muted/50 px-3 py-1.5 text-xs">
                                        <span className="font-mono">{selection.source}</span>
                                        <span className="truncate text-muted-foreground">
                                            &lt;{selection.tag}&gt; {selection.text.slice(0, 60)}
                                        </span>
                                        <div className="ml-auto flex gap-1">
                                            {canEdit && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        setTab('code');
                                                        setReveal({ path: sourceOf(selection.source).file, line: sourceOf(selection.source).line, at: Date.now() });
                                                    }}
                                                >
                                                    Edit code
                                                </Button>
                                            )}
                                            {canEdit && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        const { file, line } = sourceOf(selection.source);
                                                        setReferences([{ transport: 'object', kind: 'code', id: `${file}:${line}`, name: `${file.split('/').pop()}:${line}`, meta: { path: file, from: line, to: line } }]);
                                                        toast('Added to the chat: say what to change');
                                                    }}
                                                >
                                                    Ask the builder
                                                </Button>
                                            )}
                                            {canEdit && selection.editable === false && (
                                                <Button size="sm" variant="ghost" onClick={() => askBuilder(`Make the element at ${selection.source} ("${selection.text.slice(0, 80)}") editable as content, with a field in app/content.ts and the kit's content components.`)}>
                                                    Make this editable
                                                </Button>
                                            )}
                                            <Button size="sm" variant="ghost" onClick={() => setSelection(null)}>
                                                Dismiss
                                            </Button>
                                        </div>
                                    </div>
                                )}
                                <div className="min-h-0 flex-1">
                                    {comparing !== null && comparePreview?.url && previewUrl ? (
                                        <div className="grid h-full grid-cols-2">
                                            <div className="flex min-h-0 flex-col border-r">
                                                <p className="border-b px-2 py-1 text-xs font-medium">{pinned ? `Version ${pinned}` : 'Draft'}</p>
                                                <PreviewFrame url={previewUrl} device={device} title="The design" editing={false} selecting={false} events={{}} />
                                            </div>
                                            <div className="flex min-h-0 flex-col">
                                                <p className="flex items-center border-b px-2 py-1 text-xs font-medium">
                                                    Version {comparing}
                                                    <button type="button" className="ml-auto underline" onClick={() => setComparing(null)}>
                                                        Close
                                                    </button>
                                                </p>
                                                <PreviewFrame url={`${comparePreview.url.replace(/\/$/, '')}${path}`} device={device} title={`Version ${comparing}`} editing={false} selecting={false} events={{}} />
                                            </div>
                                        </div>
                                    ) : previewUrl ? (
                                        <PreviewFrame
                                            ref={frame}
                                            url={previewUrl}
                                            device={device}
                                            title={`Preview of ${design.name}`}
                                            editing={editing}
                                            selecting={selecting}
                                            events={{
                                                onReady: info => {
                                                    setErrors([]);
                                                    setSession('');
                                                    if (info.contentSchema) setSchema(info.contentSchema as ContentSchema);
                                                    const saved = queryClient.getQueryData<{ studioDesignContent?: { draft?: unknown } }>(['endofszn', 'studioDesignContent', design.id]);
                                                    if (pinned === null && saved?.studioDesignContent?.draft) frame.current?.post('content', { values: saved.studioDesignContent.draft });
                                                },
                                                onRoute: setPath,
                                                onErrors: setErrors,
                                                onSelect,
                                                onSession: setSession,
                                                onContentSchema: next => setSchema(next as ContentSchema | null),
                                                onContentEdit: change => {
                                                    if (change.done) setEdit({ path: change.field, value: change.value, at: Date.now() });
                                                },
                                                onContentPick: next => {
                                                    setTab('content');
                                                    setFocus({ field: next.field, at: Date.now() });
                                                    if (next.kind === 'image') setPick({ field: next.field, at: Date.now() });
                                                },
                                            }}
                                        />
                                    ) : (
                                        <p className="p-6 text-sm text-muted-foreground">Opening the preview…</p>
                                    )}
                                </div>
                            </div>
                        </ResizablePanel>
                        <ResizableHandle withHandle />
                        <ResizablePanel minSize={160}>
                            <div className="flex h-full flex-col">
                                <Tabs value={tab} onValueChange={value => setTab(value as typeof tab)}>
                                    <TabsList className="m-2">
                                        <TabsTrigger value="content">Content</TabsTrigger>
                                        {canEdit && <TabsTrigger value="code">Code</TabsTrigger>}
                                        <TabsTrigger value="checks">Checks</TabsTrigger>
                                    </TabsList>
                                </Tabs>
                                <div className="min-h-0 flex-1 border-t">
                                    {tab === 'content' && (
                                        <ContentTab
                                            designId={design.id}
                                            schema={schema}
                                            canEdit={canEdit && pinned === null}
                                            focus={focus}
                                            edit={edit}
                                            pick={pick}
                                            onPreview={values => frame.current?.post('content', { values })}
                                        />
                                    )}
                                    {tab === 'code' && canEdit && (
                                        <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading the editor…</p>}>
                                            <CodeTab
                                                designId={design.id}
                                                canEdit={canEdit}
                                                builderBusy={busy}
                                                reveal={reveal}
                                                onFocus={() => warm('code')}
                                                onSaved={onSaved}
                                                onReference={reference => {
                                                    const name = `${reference.path.split('/').pop()}:${reference.from}${reference.to > reference.from ? `-${reference.to}` : ''}`;
                                                    setReferences([{ transport: 'object', kind: 'code', id: `${reference.path}:${reference.from}-${reference.to}`, name, meta: reference }]);
                                                    toast(`Added ${name} to the chat`);
                                                }}
                                            />
                                        </Suspense>
                                    )}
                                    {tab === 'checks' && <ChecksTab designId={design.id} version={pinned} canEdit={canEdit} onFix={askBuilder} />}
                                </div>
                            </div>
                        </ResizablePanel>
                    </ResizablePanelGroup>
                </ResizablePanel>
            </ResizablePanelGroup>

            <NameDialog open={dialog === 'create'} title="New design" action="Start" initial="New design" kind="create" onClose={() => setDialog(null)} />
            <NameDialog open={dialog === 'rename'} title="Rename the design" action="Rename" initial={design.name} kind="rename" designId={design.id} onClose={() => setDialog(null)} />
            <NameDialog open={dialog === 'duplicate'} title="Duplicate the design" action="Duplicate" initial={`${design.name} copy`} kind="duplicate" designId={design.id} onClose={() => setDialog(null)} />
            <AlertDialog open={dialog === 'archive'} onOpenChange={open => !open && setDialog(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Archive {design.name}?</AlertDialogTitle>
                        <AlertDialogDescription>It leaves the list with its versions kept. A live design keeps running until another one is set live.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => archive.mutate()}>Archive</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog open={restoring !== null} onOpenChange={open => !open && setRestoring(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Restore version {restoring}?</AlertDialogTitle>
                        <AlertDialogDescription>It becomes the draft again, saved as a new version, so nothing is lost.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction disabled={busy || restore.isPending} onClick={() => restoring !== null && restore.mutate(restoring)}>
                            Restore
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

