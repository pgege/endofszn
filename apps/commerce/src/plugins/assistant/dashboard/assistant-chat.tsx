import '@copilotkit/react-core/v2/styles.css';
import '@pgege/kaboo-react/styles.css';
import { type AttachmentsConfig, CopilotChat, useAgent, useAgentContext, UseAgentUpdate } from '@copilotkit/react-core/v2';
import { type ApprovalScope, KabooProvider, useInterruptBridge } from '@pgege/kaboo-react';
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
    navigate: (path: string) => void;
    onStatus: (status: AssistantStatus) => void;
}

const INTERRUPT_RENDERERS = { approval: ApprovalCard };
const APPROVAL_SCOPES: ApprovalScope[] = ['once', 'thread'];
const FILE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,.pdf,.csv,.txt,.md,.doc,.docx,.xls,.xlsx';
const MAX_FILE_BYTES = 4_500_000;

interface ChatFile {
    kind: 'attachment';
    id: string;
    name: string;
    meta: { url: string; mimeType?: string };
}

function chatFiles(messages: ReadonlyArray<{ role: string; content?: unknown }>): ChatFile[] {
    const files = new Map<string, ChatFile>();
    for (const message of messages) {
        if (message.role !== 'user' || !Array.isArray(message.content)) continue;
        for (const part of message.content as Array<{ source?: { type?: string; value?: string; mimeType?: string }; metadata?: Record<string, unknown> }>) {
            const id = part.metadata?.kaboo_id;
            if (typeof id !== 'string' || part.source?.type !== 'url' || !part.source.value) continue;
            files.set(id, { kind: 'attachment', id, name: String(part.metadata?.kaboo_name ?? id), meta: { url: part.source.value, mimeType: part.source.mimeType } });
        }
    }
    return [...files.values()];
}

function ChatFilesSync() {
    const { agent } = useAgent({ agentId: 'merchant', updates: [UseAgentUpdate.OnMessagesChanged, UseAgentUpdate.OnStateChanged] });
    const files = chatFiles(agent.messages);
    const key = JSON.stringify(files);
    useEffect(() => {
        const state = (agent.state ?? {}) as Record<string, unknown>;
        if (JSON.stringify(state.kaboo_references ?? []) === key) return;
        agent.setState({ ...state, kaboo_references: files });
    });
    return null;
}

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

function ContextSync({ storeName, storeCode, currency, firstName, role, pathname, page }: Omit<AssistantChatProps, 'threadId' | 'channelToken' | 'navigate' | 'onStatus'>) {
    useAgentContext({
        description:
            'Where the person is in the EndofSzn dashboard: the store they selected (work in it), who they are, and the page they have open. "This product", "this order" or "this customer" means page.item',
        value: {
            store: { name: storeName, code: storeCode, currency },
            person: { firstName, role },
            ...(pathname ? { page: { path: pathname, ...(page ? { item: { kind: page.kind, id: page.id, name: page.name } } : {}) } } : {}),
        },
    });
    return null;
}

export default function AssistantChat({ threadId, channelToken, storeName, storeCode, currency, firstName, role, pathname, page, navigate, onStatus }: AssistantChatProps) {
    const copilotKitProps = useMemo(() => ({ headers: { 'vendure-token': channelToken } }), [channelToken]);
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
                />
                <ChatFilesSync />
                <CopilotChat
                    key={threadId}
                    messageView={KabooMessageView}
                    attachments={attachments}
                    className="h-full"
                    labels={{
                        chatInputPlaceholder: `Ask about products, orders or customers in ${storeName}, or attach a file`,
                        welcomeMessageText: `Hi ${firstName || 'there'}! I can look things up in ${storeName} and make changes once you approve them.`,
                        chatDisclaimerText: 'The assistant can make mistakes. Every change waits for your approval.',
                    }}
                />
            </KabooProvider>
        </NavigateContext.Provider>
    );
}
