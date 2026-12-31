import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    api,
    Badge,
    Button,
    cn,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    toast,
    useAuth,
    useChannel,
    usePermissions,
} from '@vendure/dashboard';
import { History, LayoutPanelLeft, Loader2, Maximize2, Minimize2, Minus, PanelLeft, PanelRight, PictureInPicture2, Sparkles, SquarePen, X } from 'lucide-react';
import {
    createContext,
    KeyboardEvent as ReactKeyboardEvent,
    lazy,
    ReactNode,
    Suspense,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import type { PendingReference } from '@pgege/kaboo-react';
import { Rnd } from 'react-rnd';
import { storeNameOf } from './format';
import type { AssistantStatus, Outgoing, DesignShare } from './assistant-chat';
import {
    type AssistantLayout,
    type AssistantMode,
    type AssistantRect,
    clampDockWidth,
    clampFloating,
    maxDockWidth,
    MIN_HEIGHT,
    MIN_WIDTH,
    modeRect,
    SMALL_SCREEN,
    snapTarget,
    useAreaRect,
    useMediaQuery,
    useSavedLayout,
    viewportRect,
} from './layout';
import { assistantApprovalsDocument, revokeAssistantApprovalDocument } from './operations';
import { usePageContext } from './page-context';
import { threadLabel, useAssistantThreads, type AssistantThread } from './threads';

const AssistantChat = lazy(() => import('./assistant-chat'));

/** Dispatch on window with `{ id }` to open that chat in the assistant panel. */
export const OPEN_CHAT_EVENT = 'endofszn:open-chat';

export const ASSISTANT_BUTTON_ID = 'endofszn-assistant-button';
const DEFAULT_CHANNEL_CODE = '__default_channel__';
const MANAGE_STORE = 'ManageStore';

const LAYOUTS: Array<{ mode: AssistantMode; label: string; icon: typeof PanelLeft }> = [
    { mode: 'floating', label: 'Floating', icon: PictureInPicture2 },
    { mode: 'dock-left', label: 'Docked left', icon: PanelLeft },
    { mode: 'dock-right', label: 'Docked right', icon: PanelRight },
    { mode: 'full', label: 'Full page', icon: Maximize2 },
];

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface RouteLink {
    pathname: string;
    navigate: (path: string) => void;
}

interface AssistantContextValue {
    signedIn: boolean;
    available: boolean;
    open: boolean;
    waiting: number;
    running: boolean;
    toggle: () => void;
    attach: (route: RouteLink) => () => void;
    share: (studio: DesignShare | null) => void;
    ask: (text: string) => void;
    refer: (reference: PendingReference) => void;
}

const AssistantContext = createContext<AssistantContextValue | null>(null);

export function useAssistant(): AssistantContextValue {
    const value = useContext(AssistantContext);
    if (!value) throw new Error('useAssistant must be used inside the AssistantProvider');
    return value;
}

function boxStyle({ x, y, width, height }: AssistantRect) {
    return { left: x, top: y, width, height };
}

function pointerOf(event: unknown): [number, number] | null {
    const touch = (event as TouchEvent).changedTouches?.[0];
    const source = (touch ?? event) as { clientX?: unknown; clientY?: unknown };
    return typeof source.clientX === 'number' && typeof source.clientY === 'number' ? [source.clientX, source.clientY] : null;
}

function trapFocus(event: ReactKeyboardEvent, root: HTMLElement | null) {
    const focusable = Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(element => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

function focusComposer(root: HTMLElement | null, attempts = 30) {
    const composer = root?.querySelector<HTMLTextAreaElement>('textarea');
    if (composer) composer.focus();
    else if (attempts > 0) requestAnimationFrame(() => focusComposer(root, attempts - 1));
}

function DockHandle({ width, side, onWidth }: { width: number; side: 'left' | 'right'; onWidth: (width: number) => void }) {
    const grow = side === 'right' ? 'ArrowLeft' : 'ArrowRight';
    const shrink = side === 'right' ? 'ArrowRight' : 'ArrowLeft';
    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the assistant"
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={maxDockWidth()}
            aria-valuenow={width}
            tabIndex={0}
            className="h-full w-full cursor-col-resize outline-none hover:bg-primary/20 focus-visible:bg-primary/30"
            onKeyDown={event => {
                if (event.key !== grow && event.key !== shrink) return;
                event.preventDefault();
                onWidth(clampDockWidth(width + (event.key === grow ? 16 : -16)));
            }}
        />
    );
}

function HistoryMenu({ threads, current, onSelect }: { threads: AssistantThread[]; current?: string; onSelect: (id: string) => void }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Earlier conversations" />}>
                <History />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuGroup>
                    <DropdownMenuLabel>Earlier conversations</DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                {threads.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">None yet</p>}
                <DropdownMenuRadioGroup value={current} onValueChange={value => onSelect(String(value))}>
                    {threads.slice(0, 20).map(thread => (
                        <DropdownMenuRadioItem key={thread.id} value={thread.id}>
                            <span className="truncate">{threadLabel(thread)}</span>
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function LayoutMenu({ mode, onChange }: { mode: AssistantMode; onChange: (mode: AssistantMode) => void }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Assistant layout" />}>
                <LayoutPanelLeft />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuRadioGroup value={mode} onValueChange={value => onChange(value as AssistantMode)}>
                    {LAYOUTS.map(({ mode: option, label, icon: Icon }) => (
                        <DropdownMenuRadioItem key={option} value={option}>
                            <Icon />
                            {label}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

interface SurfaceProps {
    studio: DesignShare | null;
    outbox: Outgoing[];
    onOutboxTaken: (count: number) => void;
    layout: AssistantLayout;
    setLayout: (update: (current: AssistantLayout | null) => AssistantLayout | null) => void;
    route: RouteLink | null;
    status: AssistantStatus;
    onStatus: (status: AssistantStatus) => void;
    mounted: boolean;
    setOpen: (open: boolean) => void;
    toggle: () => void;
}

function AssistantSurface({ studio, outbox, onOutboxTaken, layout, setLayout, route, status, onStatus, mounted, setOpen, toggle }: SurfaceProps) {
    const { user } = useAuth();
    const { activeChannel } = useChannel();
    const { hasPermissions } = usePermissions();
    const queryClient = useQueryClient();
    const small = useMediaQuery(SMALL_SCREEN);
    const onScreen = !!route;
    const area = useAreaRect(`${route?.pathname}|${layout.open}|${layout.mode}`);
    const panelRef = useRef<HTMLElement>(null);
    const [snap, setSnap] = useState<AssistantMode | null>(null);
    const [replyReady, setReplyReady] = useState(false);
    const [announcement, setAnnouncement] = useState('');
    const [dismissedPage, setDismissedPage] = useState<string>();

    const owner = user ? `admin:${user.id}` : undefined;
    const channelToken = activeChannel?.token;
    const storeName = storeNameOf(activeChannel) ?? '';
    const threads = useAssistantThreads(owner, channelToken);
    const { threadId, refetch: refetchThreads } = threads;
    const page = usePageContext(route?.pathname, onScreen, studio);
    const shownPage = page && dismissedPage !== route?.pathname ? page : null;

    useEffect(() => setAnnouncement(''), [threadId]);

    const update = useCallback(
        (change: Partial<AssistantLayout>) => setLayout(current => (current ? { ...current, ...change } : current)),
        [setLayout],
    );
    // A link to a chat (a notification, in the bell or an email: `?chat=<id>`) opens it in the panel.
    const { ready: threadsReady, select: selectThread } = threads;
    useEffect(() => {
        if (!threadsReady) return;
        const openChat = (id: string) => {
            selectThread(id);
            update({ open: true });
        };
        const params = new URLSearchParams(window.location.search);
        const linked = params.get('chat');
        if (linked) {
            openChat(linked);
            params.delete('chat');
            window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
        }
        const onOpen = (event: Event) => {
            const id = (event as CustomEvent<{ id?: string }>).detail?.id;
            if (id) openChat(id);
        };
        window.addEventListener(OPEN_CHAT_EVENT, onOpen);
        return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpen);
    }, [threadsReady, selectThread, update]);

    const changeMode = useCallback(
        (mode: AssistantMode) =>
            setLayout(current =>
                current
                    ? { ...current, mode, previous: mode !== 'full' ? mode : current.mode === 'full' ? current.previous : current.mode }
                    : current,
            ),
        [setLayout],
    );
    const exitFull = useCallback(
        () => setLayout(current => (current && current.mode === 'full' ? { ...current, mode: current.previous } : current)),
        [setLayout],
    );

    const floating = !small && layout.mode === 'floating';
    const docked = !small && (layout.mode === 'dock-left' || layout.mode === 'dock-right');
    const full = small || layout.mode === 'full';
    const visible = onScreen && layout.open;
    const rect = small ? viewportRect() : modeRect(layout.mode, layout, area);

    useEffect(() => {
        const style = document.documentElement.style;
        const width = `${Math.min(layout.dockWidth, maxDockWidth())}px`;
        style.setProperty('--endofszn-dock-left', visible && docked && layout.mode === 'dock-left' ? width : '0px');
        style.setProperty('--endofszn-dock-right', visible && docked && layout.mode === 'dock-right' ? width : '0px');
    }, [visible, docked, layout.mode, layout.dockWidth]);

    useEffect(
        () => () => {
            document.documentElement.style.removeProperty('--endofszn-dock-left');
            document.documentElement.style.removeProperty('--endofszn-dock-right');
        },
        [],
    );

    useEffect(() => {
        if (!onScreen) return;
        const onKey = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'j') {
                event.preventDefault();
                toggle();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onScreen, toggle]);

    const wasOpen = useRef(layout.open);
    useEffect(() => {
        if (layout.open && !wasOpen.current) {
            setReplyReady(false);
            requestAnimationFrame(() => focusComposer(panelRef.current));
        } else if (!layout.open && wasOpen.current && panelRef.current?.contains(document.activeElement)) {
            document.getElementById(ASSISTANT_BUTTON_ID)?.focus();
        }
        wasOpen.current = layout.open;
    }, [layout.open]);

    const lastPath = useRef(route?.pathname);
    useEffect(() => {
        if (!route) return;
        if (lastPath.current && lastPath.current !== route.pathname) exitFull();
        lastPath.current = route.pathname;
    }, [route, exitFull]);

    const previousStatus = useRef(status);
    useEffect(() => {
        const previous = previousStatus.current;
        previousStatus.current = status;
        if (previous.running && !status.running) {
            void refetchThreads();
            if (status.reply) setAnnouncement(`The assistant replied: ${status.reply.slice(0, 240)}`);
            if (!layout.open) setReplyReady(true);
        }
        if (previous.running !== status.running || previous.waiting !== status.waiting) {
            void queryClient.invalidateQueries({ queryKey: ['endofszn', 'assistantApprovals'] });
        }
        if (status.waiting > previous.waiting && !layout.open) {
            toast(status.waiting === 1 ? 'The assistant is waiting for you' : `${status.waiting} things are waiting for you in the assistant`, {
                action: { label: 'Open', onClick: () => setOpen(true) },
            });
        }
    }, [status, layout.open, queryClient, setOpen, refetchThreads]);

    const { data: approvals } = useQuery({
        queryKey: ['endofszn', 'assistantApprovals', threadId],
        enabled: mounted && !!threadId,
        queryFn: () => api.query(assistantApprovalsDocument, { conversation: threadId ?? '' }),
        refetchInterval: 60_000,
    });
    const revoke = useMutation({
        mutationFn: (id: string) => api.mutate(revokeAssistantApprovalDocument, { id }),
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['endofszn', 'assistantApprovals'] }),
        onError: () => toast('That permission could not be stopped. Try again.'),
    });
    const allowed = approvals?.assistantApprovals ?? [];

    const onKeyDown = (event: ReactKeyboardEvent) => {
        if (!panelRef.current?.contains(event.target as Node)) return;
        if (event.key === 'Escape' && layout.mode === 'full' && !small) {
            event.preventDefault();
            exitFull();
        } else if (event.key === 'Tab' && full) {
            trapFocus(event, panelRef.current);
        }
    };

    const navigate = route?.navigate ?? (() => undefined);

    return (
        <div className="pointer-events-none fixed inset-0 z-40">
            {snap && visible && (
                <div aria-hidden="true" className="absolute rounded-xl border-2 border-primary/60 bg-primary/10" style={boxStyle(modeRect(snap, layout, area))} />
            )}
            <Rnd
                className={visible ? 'pointer-events-auto' : 'pointer-events-none'}
                style={{ visibility: visible ? 'visible' : 'hidden' }}
                bounds="parent"
                position={{ x: rect.x, y: rect.y }}
                size={{ width: rect.width, height: rect.height }}
                minWidth={full ? undefined : MIN_WIDTH}
                minHeight={floating ? MIN_HEIGHT : undefined}
                maxWidth={docked ? maxDockWidth() : undefined}
                disableDragging={!floating}
                dragHandleClassName="endofszn-assistant-handle"
                cancel=".endofszn-assistant-controls"
                enableResizing={floating ? true : docked ? { left: layout.mode === 'dock-right', right: layout.mode === 'dock-left' } : false}
                resizeHandleComponent={
                    docked
                        ? {
                              left: <DockHandle width={layout.dockWidth} side="right" onWidth={dockWidth => update({ dockWidth })} />,
                              right: <DockHandle width={layout.dockWidth} side="left" onWidth={dockWidth => update({ dockWidth })} />,
                          }
                        : undefined
                }
                onDrag={event => {
                    const pointer = pointerOf(event);
                    setSnap(pointer ? snapTarget(pointer[0], pointer[1], area) : null);
                }}
                onDragStop={(event, position) => {
                    const pointer = pointerOf(event);
                    const target = pointer ? snapTarget(pointer[0], pointer[1], area) : null;
                    setSnap(null);
                    if (target) changeMode(target);
                    else update({ floating: clampFloating({ ...layout.floating, x: position.x, y: position.y }) });
                }}
                onResize={(_event, _direction, element) => {
                    if (docked) update({ dockWidth: clampDockWidth(element.offsetWidth) });
                }}
                onResizeStop={(_event, _direction, element, _delta, position) => {
                    if (floating) {
                        update({ floating: clampFloating({ x: position.x, y: position.y, width: element.offsetWidth, height: element.offsetHeight }) });
                    } else if (docked) {
                        update({ dockWidth: clampDockWidth(element.offsetWidth) });
                    }
                }}
            >
                <section
                    ref={panelRef}
                    role={full ? 'dialog' : 'region'}
                    aria-modal={full ? true : undefined}
                    aria-label="Assistant"
                    onKeyDown={onKeyDown}
                    className={cn(
                        'flex h-full w-full flex-col overflow-hidden bg-background text-foreground',
                        floating && 'rounded-xl border shadow-2xl',
                        layout.mode === 'dock-left' && !small && 'border-r',
                        layout.mode === 'dock-right' && !small && 'border-l',
                        layout.mode === 'full' && !small && 'rounded-xl border',
                    )}
                >
                    <header
                        className={cn(
                            'endofszn-assistant-handle flex shrink-0 items-center gap-2 border-b px-3 py-2',
                            floating && 'cursor-move select-none',
                        )}
                    >
                        <Sparkles className="size-4 shrink-0 text-primary" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">Assistant</p>
                            <p className="truncate text-xs text-muted-foreground">{storeName}</p>
                        </div>
                        <div className="endofszn-assistant-controls flex shrink-0 items-center gap-0.5">
                            <HistoryMenu threads={threads.threads} current={threadId} onSelect={threads.select} />
                            <Button variant="ghost" size="icon-sm" aria-label="New conversation" onClick={threads.startNew}>
                                <SquarePen />
                            </Button>
                            {!small && <LayoutMenu mode={layout.mode} onChange={changeMode} />}
                            {layout.mode === 'full' && !small && (
                                <Button variant="ghost" size="icon-sm" aria-label="Exit full page" onClick={exitFull}>
                                    <Minimize2 />
                                </Button>
                            )}
                            <Button variant="ghost" size="icon-sm" aria-label="Minimize the assistant" onClick={() => setOpen(false)}>
                                <Minus />
                            </Button>
                        </div>
                    </header>
                    {(shownPage || allowed.length > 0) && (
                        <div className="flex shrink-0 flex-wrap gap-1.5 border-b px-3 py-2 text-xs">
                            {shownPage && (
                                <span className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5">
                                    <span className="truncate">
                                        {shownPage.label}: {shownPage.name}
                                    </span>
                                    <button
                                        type="button"
                                        className="rounded-full p-0.5 hover:bg-background"
                                        aria-label={`Stop sharing ${shownPage.label.toLowerCase()} ${shownPage.name} with the assistant`}
                                        onClick={() => setDismissedPage(route?.pathname)}
                                    >
                                        <X className="size-3" aria-hidden="true" />
                                    </button>
                                </span>
                            )}
                            {allowed.map(approval => (
                                <span key={approval.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5">
                                    <span className="truncate">Allowed in this chat: {approval.label}</span>
                                    <span aria-hidden="true">·</span>
                                    <button
                                        type="button"
                                        className="font-medium underline-offset-2 hover:underline"
                                        aria-label={`Stop allowing ${approval.label}`}
                                        disabled={revoke.isPending}
                                        onClick={() => revoke.mutate(String(approval.id))}
                                    >
                                        Stop
                                    </button>
                                </span>
                            ))}
                        </div>
                    )}
                    <div className="min-h-0 flex-1">
                        {mounted && threads.ready && threadId && channelToken ? (
                            <Suspense fallback={<Loading />}>
                                <AssistantChat
                                    threadId={threadId}
                                    channelToken={channelToken}
                                    storeName={storeName}
                                    storeCode={activeChannel?.code ?? ''}
                                    currency={activeChannel?.defaultCurrencyCode}
                                    firstName={user?.firstName}
                                    role={hasPermissions([MANAGE_STORE]) ? 'owner' : 'staff'}
                                    pathname={dismissedPage === route?.pathname ? undefined : route?.pathname}
                                    page={shownPage}
                                    studio={studio}
                                    outbox={outbox}
                                    onOutboxTaken={onOutboxTaken}
                                    navigate={navigate}
                                    onStatus={onStatus}
                                />
                            </Suspense>
                        ) : (
                            <Loading />
                        )}
                    </div>
                    <div aria-live="polite" className="sr-only">
                        {announcement}
                    </div>
                </section>
            </Rnd>
            {!layout.open && mounted && onScreen && (
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                    aria-label={`Open the assistant${status.waiting ? `, ${status.waiting} waiting for you` : ''}`}
                    className={cn(
                        'pointer-events-auto fixed bottom-4 right-4 flex items-center gap-2 rounded-full border bg-background px-4 py-2 text-sm shadow-lg hover:bg-muted',
                        status.waiting > 0 && 'ring-2 ring-primary motion-safe:animate-pulse',
                    )}
                >
                    {status.running ? (
                        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                        <Sparkles className="size-4 text-primary" aria-hidden="true" />
                    )}
                    <span>{status.running ? 'Working…' : replyReady ? 'Reply ready' : 'Assistant'}</span>
                    {status.waiting > 0 && <Badge variant="primary">{status.waiting}</Badge>}
                </button>
            )}
        </div>
    );
}

function Loading() {
    return (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            Loading the assistant…
        </div>
    );
}

export function AssistantProvider({ children }: { children: ReactNode }) {
    const { isAuthenticated, user } = useAuth();
    const { activeChannel } = useChannel();
    const available = isAuthenticated && !!user && !!activeChannel && activeChannel.code !== DEFAULT_CHANNEL_CODE;
    const { layout, setLayout } = useSavedLayout(available);
    const [route, setRoute] = useState<RouteLink | null>(null);
    const [status, setStatus] = useState<AssistantStatus>({ running: false, waiting: 0 });
    const [mounted, setMounted] = useState(false);
    const [studio, setStudio] = useState<DesignShare | null>(null);
    const [outbox, setOutbox] = useState<Outgoing[]>([]);

    const setOpen = useCallback((open: boolean) => setLayout(current => (current ? { ...current, open } : current)), [setLayout]);
    const ask = useCallback(
        (text: string) => {
            setOutbox(items => [...items, { kind: 'message', text }]);
            setOpen(true);
        },
        [setOpen],
    );
    const refer = useCallback(
        (reference: PendingReference) => {
            setOutbox(items => [...items, { kind: 'reference', reference }]);
            setOpen(true);
        },
        [setOpen],
    );
    const takeOutbox = useCallback((count: number) => setOutbox(items => items.slice(count)), []);
    const toggle = useCallback(() => setLayout(current => (current ? { ...current, open: !current.open } : current)), [setLayout]);
    const attach = useCallback((next: RouteLink) => {
        setRoute(next);
        return () => setRoute(current => (current === next ? null : current));
    }, []);

    useEffect(() => {
        if (layout?.open) setMounted(true);
    }, [layout?.open]);

    const signedIn = isAuthenticated && !!user;
    const value = useMemo(
        () => ({ signedIn, available: available && !!layout, open: !!layout?.open, waiting: status.waiting, running: status.running, toggle, attach, share: setStudio, ask, refer }),
        [signedIn, available, layout, status.waiting, status.running, toggle, attach, ask, refer],
    );

    return (
        <AssistantContext.Provider value={value}>
            {children}
            {available && layout && (
                <AssistantSurface
                    studio={route?.pathname.startsWith('/designs/') ? studio : null}
                    outbox={outbox}
                    onOutboxTaken={takeOutbox}
                    layout={layout}
                    setLayout={setLayout}
                    route={route}
                    status={status}
                    onStatus={setStatus}
                    mounted={mounted}
                    setOpen={setOpen}
                    toggle={toggle}
                />
            )}
        </AssistantContext.Provider>
    );
}
