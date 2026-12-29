import '@copilotkit/react-core/v2/styles.css';
import '@pgege/kaboo-react/styles.css';
import { type AttachmentsConfig, CopilotChat, type CopilotChatInput, type ToolsMenuItem, useAgent, useAgentContext, UseAgentUpdate, useCopilotKit } from '@copilotkit/react-core/v2';
import { type ApprovalScope, DrillDetailView, GlassTabs, KabooProvider, type KabooSlots, type PendingReference, useAskUserTool, useKabooSend, useReferences } from '@pgege/kaboo-react';
import { KabooChatInput, KabooMessageView } from '@pgege/kaboo-react/copilotkit';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, Popover, PopoverContent, PopoverTrigger, toast } from '@vendure/dashboard';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { parse } from 'graphql';
import { History, Paperclip, Plus, X } from 'lucide-react';
import { type ComponentProps, useContext, useEffect, useMemo, useState } from 'react';
import { ApprovalCard } from './approval-card';
import { restoreRunVersionDocument, runVersionsDocument } from './operations';
import { uploadChatFile, useChatUploads } from './upload-file';
import { MERCHANT_RUNTIME_URL } from './threads';
import { MerchantToolCards, merchantToolRenderers, NavigateContext } from './tool-cards';

export interface AssistantStatus {
    running: boolean;
    waiting: number;
    reply?: string;
}

export interface PageContext {
    kind: string;
    id: string;
    name: string;
    label: string;
}

export interface StudioShare {
    design: { id: string; name: string };
    path: string;
    /** The screen the person previews on, so the agent looks at what they see (and checks the other too). */
    device: 'phone' | 'desktop';
    selection: { source: string; text: string; tag: string } | null;
    /** On a design page: what the person is looking at (v3 for a version, cr/2 for a change request). */
    revision?: string;
}

export type Outgoing = { kind: 'message'; text: string } | { kind: 'reference'; reference: PendingReference };

export interface AssistantChatProps {
    threadId: string;
    channelToken: string;
    storeName: string;
    storeCode: string;
    currency?: string;
    firstName?: string;
    role: 'owner' | 'staff';
    pathname?: string;
    page: PageContext | null;
    studio: StudioShare | null;
    outbox: Outgoing[];
    onOutboxTaken: (count: number) => void;
    navigate: (path: string) => void;
    onStatus: (status: AssistantStatus) => void;
}

const INTERRUPT_RENDERERS = { approval: ApprovalCard };
const APPROVAL_SCOPES: ApprovalScope[] = ['once', 'thread'];
const FILE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,.pdf,.csv,.txt,.md,.doc,.docx,.xls,.xlsx,.zip';
// Large files go straight to storage and are worked with in the files sandbox (files_run), so the limit is storage's.
const MAX_FILE_BYTES = 500 * 1024 * 1024;

function useFileUploads(conversation: string): AttachmentsConfig {
    return useMemo(
        () => ({
            enabled: true,
            accept: FILE_TYPES,
            maxSize: MAX_FILE_BYTES,
            // Files upload side by side (each in parallel parts); the person can attach a zip and a sheet at once.
            maxConcurrentUploads: 3,
            onUpload: async (file: File) => {
                const uploaded = await uploadChatFile(conversation, file);
                // What the model is given: the file when it can read it whole, otherwise a note pointing to files_run.
                return {
                    type: 'url',
                    value: uploaded.assistantUrl,
                    mimeType: uploaded.assistantMimeType,
                    metadata: { kaboo_id: uploaded.id, kaboo_kind: 'file', kaboo_name: uploaded.name },
                };
            },
            onUploadFailed: error => toast.error(error.message),
        }),
        [conversation],
    );
}

const DROPPED = /network|fetch|load failed|terminated|connection|offline/i;

function ReconnectOnDrop() {
    const { agent } = useAgent({ agentId: 'merchant' });
    const { copilotkit } = useCopilotKit();
    useEffect(() => {
        let cancelled = false;
        const reconnect = async (attempt: number) => {
            if (cancelled || attempt > 5) return;
            if (!navigator.onLine) await new Promise(resolve => window.addEventListener('online', resolve, { once: true }));
            await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
            if (cancelled) return;
            await copilotkit.connectAgent({ agent }).catch(() => reconnect(attempt + 1));
        };
        const subscription = agent.subscribe({
            onRunFailed: ({ error }) => {
                if (!navigator.onLine || DROPPED.test(error instanceof Error ? error.message : String(error))) void reconnect(1);
            },
        });
        return () => {
            cancelled = true;
            subscription.unsubscribe();
        };
    }, [agent, copilotkit]);
    return null;
}

function TurnVersions({ runIds, canRestore }: { runIds: string[]; canRestore: boolean }) {
    const navigate = useContext(NavigateContext);
    const queryClient = useQueryClient();
    const runs = useMemo(() => [...runIds].sort(), [runIds]);
    const { data } = useQuery({
        queryKey: ['endofszn', 'studioRunVersions', runs],
        enabled: runs.length > 0,
        queryFn: () => api.query(runVersionsDocument, { runs }),
        staleTime: 60_000,
    });
    const restore = useMutation({
        mutationFn: (target: { design: string; version: number }) => api.mutate(restoreRunVersionDocument, target),
        onSuccess: result => {
            toast.success(`Restored as version ${result.restoreStudioDesignVersion.number}`);
            void queryClient.invalidateQueries({ predicate: query => /studioDesignVersions|studioDesigns/.test(query.queryHash) });
        },
        onError: error => toast.error(error instanceof Error ? error.message : 'That version could not be restored'),
    });
    const latest = new Map<string, NonNullable<typeof data>['studioRunVersions'][number]>();
    for (const entry of data?.studioRunVersions ?? []) {
        const known = latest.get(entry.design);
        if (!known || entry.version.number > known.version.number) latest.set(entry.design, entry);
    }
    if (!latest.size) return null;
    return (
        <div className="my-2 space-y-2">
            {[...latest.values()].map(entry => (
                <div key={entry.design} className="space-y-2 rounded-lg border bg-card p-3 text-sm">
                    <p className="flex items-center gap-2 font-medium">
                        <History className="size-4 text-primary" aria-hidden="true" />
                        {entry.designName} · version {entry.version.number}
                    </p>
                    <p className="text-muted-foreground">{entry.version.message}</p>
                    <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => navigate(`/studio/${entry.design}?version=${entry.version.number}`)}>
                            Preview
                        </Button>
                        {canRestore && (
                            <Button size="sm" variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate({ design: entry.design, version: entry.version.number })}>
                                Restore
                            </Button>
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
}

interface DesignStep {
    entityId: string | null;
    action: string;
    summary: string;
    createdAt: string;
    changes: { changeRequest?: { after?: number }; version?: { after?: number } } | null;
}

const TURN_DESIGNS = /* GraphQL */ `
    query EndofsznTurnDesigns($runIds: [String!]) {
        storeActivity(options: { entity: "Design", runIds: $runIds, take: 50 }) {
            items { entityId action summary createdAt changes }
        }
    }
`;

interface MergeFromChat {
    mergeChangeRequest: { merged: boolean; reason: string | null; conflicts: string[]; version: { number: number } | null; checks: Array<{ name: string; status: string }> };
}

const MERGE_FROM_CHAT = parse(/* GraphQL */ `
    mutation EndofsznMergeFromChat($artifactId: String!, $number: Int!) {
        mergeChangeRequest(artifactId: $artifactId, number: $number) { merged reason conflicts version { number } checks { name status } }
    }
`) as TypedDocumentNode<MergeFromChat, { artifactId: string; number: number }>;

/** After a turn that worked on designs: each design's change request or new version, to open, merge or publish. */
function TurnDesigns({ runIds, canMerge }: { runIds: string[]; canMerge: boolean }) {
    const navigate = useContext(NavigateContext);
    const queryClient = useQueryClient();
    const runs = useMemo(() => [...runIds].sort(), [runIds]);
    const { data } = useQuery({
        queryKey: ['endofszn', 'designs', 'turn', runs],
        enabled: runs.length > 0,
        queryFn: () => api.query<{ storeActivity: { items: DesignStep[] } }, { runIds: string[] }>(TURN_DESIGNS, { runIds: runs }),
        staleTime: 30_000,
    });
    const merge = useMutation({
        mutationFn: (target: { artifactId: string; number: number }) => api.mutate(MERGE_FROM_CHAT, target),
        onSuccess: ({ mergeChangeRequest: result }) => {
            if (result.merged) toast.success(`Merged as version ${result.version?.number}`);
            else if (result.reason === 'conflict') toast.error(`It conflicts with the latest version in ${result.conflicts.join(', ')}`);
            else if (result.reason === 'checks') toast.error(`Not merged: ${result.checks.filter(check => check.status === 'failed').map(check => check.name).join(', ')} failed`);
            else toast.error('There was nothing to merge');
            void queryClient.invalidateQueries({ queryKey: ['endofszn', 'designs'] });
        },
        onError: error => toast.error(error instanceof Error ? error.message : "That change request couldn't be merged"),
    });
    // Newest step per design: what the turn left (an open change request, or the version it was merged into).
    const latest = new Map<string, DesignStep>();
    for (const step of data?.storeActivity.items ?? []) if (step.entityId && !latest.has(step.entityId)) latest.set(step.entityId, step);
    if (!latest.size) return null;
    return (
        <div className="my-2 space-y-2">
            {[...latest.entries()].map(([design, step]) => {
                const changeRequest = step.changes?.changeRequest?.after;
                const version = step.changes?.version?.after;
                const open = !!changeRequest && ['change-request-opened', 'pushed', 'saved', 'change-request-reopened'].includes(step.action);
                const at = open ? `cr/${changeRequest}` : version ? `v${version}` : undefined;
                return (
                    <div key={design} className="space-y-2 rounded-lg border bg-card p-3 text-sm">
                        <p className="flex items-center gap-2 font-medium">
                            <History className="size-4 text-primary" aria-hidden="true" />
                            {open ? `Change request ${changeRequest}` : version ? `Version ${version}` : 'Design'}
                        </p>
                        <p className="text-muted-foreground">{step.summary}</p>
                        <div className="flex gap-2">
                            <Button size="sm" variant="outline" onClick={() => navigate(`/designs/${design}${at ? `?at=${at}` : ''}`)}>
                                Open
                            </Button>
                            {open && canMerge && (
                                <Button size="sm" variant="ghost" disabled={merge.isPending} onClick={() => merge.mutate({ artifactId: design, number: changeRequest })}>
                                    Merge
                                </Button>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function ReferenceTray() {
    const { pending, removeReference, clearReferences } = useReferences();
    const { agent } = useAgent({ agentId: 'merchant' });
    useEffect(() => {
        const subscription = agent.subscribe({ onRunStartedEvent: () => clearReferences() });
        return () => subscription.unsubscribe();
    }, [agent, clearReferences]);
    if (!pending.length) return null;
    return (
        <div className="flex shrink-0 flex-wrap gap-1.5 border-b px-3 py-2 text-xs" aria-label="Added to your next message">
            {pending.map(reference => (
                <span key={reference.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5">
                    <span className="truncate font-mono">{reference.name}</span>
                    <button type="button" className="rounded-full p-0.5 hover:bg-background" aria-label={`Remove ${reference.name}`} onClick={() => removeReference(reference.id)}>
                        <X className="size-3" aria-hidden="true" />
                    </button>
                </span>
            ))}
        </div>
    );
}

const FILE_KEYWORDS = ['upload', 'photo', 'image', 'picture', 'pdf', 'csv', 'text', 'word', 'excel', 'document'];

function AddMenu({ onAddFile, toolsMenu, disabled }: ComponentProps<typeof CopilotChatInput.AddMenuButton>) {
    const [open, setOpen] = useState(false);
    const tools = (toolsMenu ?? []).filter((item): item is ToolsMenuItem & { action: () => void } => item !== '-' && typeof item.action === 'function');
    const choose = (action: () => void) => {
        setOpen(false);
        action();
    };
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={<Button type="button" variant="ghost" size="icon" className="ml-1 rounded-full" aria-label="Add to your message" disabled={disabled || (!onAddFile && !tools.length)} />}
            >
                <Plus className="size-5" aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="w-80 p-0">
                <Command>
                    <CommandInput placeholder="Search what to add" />
                    <CommandList>
                        <CommandEmpty>Nothing matches</CommandEmpty>
                        <CommandGroup heading="Add">
                            {onAddFile && (
                                <CommandItem value="Attach a picture or file" keywords={FILE_KEYWORDS} onSelect={() => choose(onAddFile)}>
                                    <Paperclip aria-hidden="true" />
                                    <span className="flex flex-col">
                                        <span>Attach a picture or file</span>
                                        <span className="text-xs text-muted-foreground">Pictures, PDF, CSV, text, Word or Excel</span>
                                    </span>
                                </CommandItem>
                            )}
                            {tools.map(item => (
                                <CommandItem key={item.label} value={item.label} onSelect={() => choose(item.action)}>
                                    {item.label}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0);

/** Each file still uploading, with real progress; CopilotKit's attachment chip only spins. */
function UploadStatus() {
    const uploads = useChatUploads();
    if (!uploads.length) return null;
    return (
        <div className="flex flex-col gap-1.5 px-3 pb-2" role="status" aria-live="polite">
            {uploads.map(upload => {
                const percent = upload.total ? Math.min(100, Math.round((upload.sent / upload.total) * 100)) : 0;
                return (
                    <div key={upload.id} className="text-xs">
                        <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate">{upload.state === 'failed' ? upload.error : `Uploading ${upload.name}`}</span>
                            {upload.state !== 'failed' && (
                                <span className="shrink-0 tabular-nums text-muted-foreground">
                                    {upload.state === 'finishing' ? 'Checking…' : `${percent}% · ${megabytes(upload.sent)} of ${megabytes(upload.total)} MB`}
                                </span>
                            )}
                        </div>
                        {upload.state !== 'failed' && (
                            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                                <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${upload.state === 'finishing' ? 100 : percent}%` }} />
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

/** The composer: a new message skips anything waiting for the person (AGENTS.md), and keeps the add menu. */
function ChatInput(props: ComponentProps<typeof KabooChatInput>) {
    return (
        <>
            <UploadStatus />
            <KabooChatInput {...props} addMenuButton={AddMenu} />
        </>
    );
}
const CHAT_INPUT = ChatInput as unknown as ComponentProps<typeof CopilotChat>['input'];

function showInterruptError(message: string) {
    toast.error(message);
}

function lastReply(messages: ReadonlyArray<{ role: string; content?: unknown }>): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.role === 'user') return undefined;
        if (message.role === 'assistant' && typeof message.content === 'string' && message.content.trim()) return message.content;
    }
    return undefined;
}

function StatusSync({ onStatus }: { onStatus: (status: AssistantStatus) => void }) {
    const { agent } = useAgent({ agentId: 'merchant', updates: [UseAgentUpdate.OnRunStatusChanged, UseAgentUpdate.OnMessagesChanged] });
    const [waiting, setWaiting] = useState(0);
    useEffect(() => {
        // A run that stops for the person ends with its open approvals (interrupts) or questions (pending browser tools).
        const subscription = agent.subscribe({
            onRunStartedEvent: () => setWaiting(0),
            onRunFinishedEvent: params => setWaiting(params.outcome === 'interrupt' ? params.interrupts.length : params.outcome === 'success' ? params.pendingToolCallIds.length : 0),
            onRunFailed: () => setWaiting(0),
        });
        return () => subscription.unsubscribe();
    }, [agent]);
    const running = agent.isRunning;
    const reply = lastReply(agent.messages);
    useEffect(() => onStatus({ running, waiting, reply }), [onStatus, running, waiting, reply]);
    return null;
}

/** Questions are a tool the browser runs (kaboo-workflows client_tools: [ask_user]). */
function BrowserTools() {
    useAskUserTool();
    return null;
}

function today() {
    const now = new Date();
    return { date: now.toLocaleDateString('en-CA'), weekday: now.toLocaleDateString('en-US', { weekday: 'long' }), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

function ContextSync({ storeName, storeCode, currency, firstName, role, pathname, page, studio }: Omit<AssistantChatProps, 'threadId' | 'channelToken' | 'navigate' | 'onStatus' | 'outbox' | 'onOutboxTaken'>) {
    useAgentContext({
        description:
            'Where the person is in the EndofSzn dashboard: the store they selected (work in it), who they are, today\'s date in their time zone, and the page they have open. "This product", "this order" or "this customer" means page.item. On a design page, studio names the design they have open (its id, as --artifact-id for eos), what they are looking at (revision: v<n> for a version, cr/<n> for a change request), the page its preview shows, the screen they preview it on (phone or desktop) and any element they picked in it.',
        value: {
            store: { name: storeName, code: storeCode, currency },
            person: { firstName, role },
            today: today(),
            ...(pathname ? { page: { path: pathname, ...(page ? { item: { kind: page.kind, id: page.id, name: page.name } } : {}) } } : {}),
            ...(studio
                ? {
                      studio: {
                          design: studio.design,
                          ...(studio.revision ? { revision: studio.revision } : {}),
                          preview: { path: studio.path, device: studio.device, ...(studio.selection ? { picked: { source: studio.selection.source, text: studio.selection.text } } : {}) },
                      },
                  }
                : {}),
        },
    });
    return null;
}

function OutboxSync({ outbox, onTaken }: { outbox: Outgoing[]; onTaken: (count: number) => void }) {
    const { addReference } = useReferences();
    const send = useKabooSend('merchant');
    useEffect(() => {
        if (!outbox.length) return;
        for (const item of outbox) {
            if (item.kind === 'reference') addReference(item.reference);
            else void send(item.text);
        }
        onTaken(outbox.length);
    }, [outbox, addReference, send, onTaken]);
    return null;
}

export default function AssistantChat({ threadId, channelToken, storeName, storeCode, currency, firstName, role, pathname, page, studio, outbox, onOutboxTaken, navigate, onStatus }: AssistantChatProps) {
    const design = studio?.design.id;
    const canRestore = role === 'owner';
    const slots = useMemo<KabooSlots>(
        () => ({
            turnFooter: ({ runIds }) => (
                <>
                    <TurnVersions runIds={runIds} canRestore={canRestore} />
                    <TurnDesigns runIds={runIds} canMerge={canRestore} />
                </>
            ),
        }),
        [canRestore],
    );
    const copilotKitProps = useMemo(() => ({ headers: { 'vendure-token': channelToken } }), [channelToken]);
    const properties = useMemo(() => (design ? { design } : undefined), [design]);
    const attachments = useFileUploads(threadId);

    return (
        <NavigateContext.Provider value={navigate}>
            <KabooProvider
                runtimeUrl={MERCHANT_RUNTIME_URL}
                agent="merchant"
                threadId={threadId}
                toolRenderers={merchantToolRenderers}
                interruptRenderers={INTERRUPT_RENDERERS}
                approvalScopes={APPROVAL_SCOPES}
                copilotKitProps={copilotKitProps}
                properties={properties}
                slots={slots}
                onInterruptError={showInterruptError}
            >
                <MerchantToolCards />
                <BrowserTools />
                <StatusSync onStatus={onStatus} />
                <ContextSync
                    storeName={storeName}
                    storeCode={storeCode}
                    currency={currency}
                    firstName={firstName}
                    role={role}
                    pathname={pathname}
                    page={page}
                    studio={studio}
                />
                <OutboxSync outbox={outbox} onTaken={onOutboxTaken} />
                <ReconnectOnDrop />
                <div className="flex h-full flex-col">
                    <GlassTabs />
                    <ReferenceTray />
                    <div className="relative min-h-0 flex-1">
                        <CopilotChat
                            key={threadId}
                            messageView={KabooMessageView}
                            input={CHAT_INPUT}
                            attachments={attachments}
                            className="h-full"
                            labels={{
                                chatInputPlaceholder: `Ask about products, orders or customers in ${storeName}, or attach a file`,
                                welcomeMessageText: `Hi ${firstName || 'there'}! I can look things up in ${storeName} and make changes once you approve them.`,
                                chatDisclaimerText: 'The assistant can make mistakes. Every change waits for your approval.',
                            }}
                        />
                        <DrillDetailView />
                    </div>
                </div>
            </KabooProvider>
        </NavigateContext.Provider>
    );
}
