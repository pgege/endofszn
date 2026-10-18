import '@copilotkit/react-core/v2/styles.css';
import '@pgege/kaboo-react/styles.css';
import { type AttachmentsConfig, CopilotChat, useAgent, useAgentContext, UseAgentUpdate, useCopilotKit } from '@copilotkit/react-core/v2';
import { type ApprovalScope, KabooProvider, type PendingReference, useInterruptBridge, useReferences } from '@pgege/kaboo-react';
import { X } from 'lucide-react';
import { KabooMessageView } from '@pgege/kaboo-react/copilotkit';
import { api, toast } from '@vendure/dashboard';
import { useEffect, useMemo } from 'react';
import { ApprovalCard } from './approval-card';
import { uploadAssistantFileDocument } from './operations';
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
    selection: { source: string; text: string; tag: string } | null;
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
const FILE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,.pdf,.csv,.txt,.md,.doc,.docx,.xls,.xlsx';
const MAX_FILE_BYTES = 4_500_000;

function useFileUploads(conversation: string): AttachmentsConfig {
    return useMemo(
        () => ({
            enabled: true,
            accept: FILE_TYPES,
            maxSize: MAX_FILE_BYTES,
            onUpload: async (file: File) => {
                const result = await api.uploadWithProgress(uploadAssistantFileDocument, { conversation, file });
                if (!result.success) {
                    throw new Error(('detail' in result && result.detail) || `${file.name} couldn't be attached`);
                }
                const uploaded = result.data.uploadAssistantFile;
                return {
                    type: 'url',
                    value: uploaded.url,
                    mimeType: uploaded.mimeType,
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
    const { active, answered } = useInterruptBridge();
    const waiting = active.filter(item => !answered.has(item.id)).length;
    const running = agent.isRunning;
    const reply = lastReply(agent.messages);
    useEffect(() => onStatus({ running, waiting, reply }), [onStatus, running, waiting, reply]);
    return null;
}

function today() {
    const now = new Date();
    return { date: now.toLocaleDateString('en-CA'), weekday: now.toLocaleDateString('en-US', { weekday: 'long' }), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

function ContextSync({ storeName, storeCode, currency, firstName, role, pathname, page, studio }: Omit<AssistantChatProps, 'threadId' | 'channelToken' | 'navigate' | 'onStatus' | 'outbox' | 'onOutboxTaken'>) {
    useAgentContext({
        description:
            'Where the person is in the EndofSzn dashboard: the store they selected (work in it), who they are, today\'s date in their time zone, and the page they have open. "This product", "this order" or "this customer" means page.item. In the Storefront studio, studio names the design they have open (its id, for GraphQL), the page its preview shows and the element they picked in it.',
        value: {
            store: { name: storeName, code: storeCode, currency },
            person: { firstName, role },
            today: today(),
            ...(pathname ? { page: { path: pathname, ...(page ? { item: { kind: page.kind, id: page.id, name: page.name } } : {}) } } : {}),
            ...(studio
                ? { studio: { design: studio.design, preview: { path: studio.path, ...(studio.selection ? { picked: { source: studio.selection.source, text: studio.selection.text } } : {}) } } }
                : {}),
        },
    });
    return null;
}

function OutboxSync({ outbox, onTaken }: { outbox: Outgoing[]; onTaken: (count: number) => void }) {
    const { addReference } = useReferences();
    const { agent } = useAgent({ agentId: 'merchant' });
    const { copilotkit } = useCopilotKit();
    useEffect(() => {
        if (!outbox.length) return;
        for (const item of outbox) {
            if (item.kind === 'reference') {
                addReference(item.reference);
            } else {
                agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: item.text });
                void copilotkit.runAgent({ agent });
            }
        }
        onTaken(outbox.length);
    }, [outbox, addReference, agent, copilotkit, onTaken]);
    return null;
}

export default function AssistantChat({ threadId, channelToken, storeName, storeCode, currency, firstName, role, pathname, page, studio, outbox, onOutboxTaken, navigate, onStatus }: AssistantChatProps) {
    const design = studio?.design.id;
    const copilotKitProps = useMemo(() => ({ headers: { 'vendure-token': channelToken }, ...(design ? { properties: { design } } : {}) }), [channelToken, design]);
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
            >
                <MerchantToolCards />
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
                    <ReferenceTray />
                    <CopilotChat
                        key={threadId}
                        messageView={KabooMessageView}
                        attachments={attachments}
                        className="min-h-0 flex-1"
                        labels={{
                            chatInputPlaceholder: `Ask about products, orders or customers in ${storeName}, or attach a file`,
                            welcomeMessageText: `Hi ${firstName || 'there'}! I can look things up in ${storeName} and make changes once you approve them.`,
                            chatDisclaimerText: 'The assistant can make mistakes. Every change waits for your approval.',
                        }}
                    />
                </div>
            </KabooProvider>
        </NavigateContext.Provider>
    );
}
