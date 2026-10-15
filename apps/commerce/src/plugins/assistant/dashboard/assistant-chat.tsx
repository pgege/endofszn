import '@copilotkit/react-core/v2/styles.css';
import '@pgege/kaboo-react/styles.css';
import { CopilotChat, useAgent, useAgentContext, UseAgentUpdate } from '@copilotkit/react-core/v2';
import { type ApprovalScope, KabooProvider, useInterruptBridge } from '@pgege/kaboo-react';
import { KabooMessageView } from '@pgege/kaboo-react/copilotkit';
import { useEffect, useMemo } from 'react';
import { ApprovalCard } from './approval-card';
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
    firstName?: string;
    page: PageContext | null;
    navigate: (path: string) => void;
    onStatus: (status: AssistantStatus) => void;
}

const INTERRUPT_RENDERERS = { approval: ApprovalCard };
const APPROVAL_SCOPES: ApprovalScope[] = ['once', 'thread'];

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

function PageContextSync({ page }: { page: PageContext }) {
    useAgentContext({
        description: 'The dashboard page the person has open; "this product", "this order" or "this customer" means this one',
        value: { kind: page.kind, id: page.id, name: page.name },
    });
    return null;
}

export default function AssistantChat({ threadId, channelToken, storeName, firstName, page, navigate, onStatus }: AssistantChatProps) {
    const copilotKitProps = useMemo(() => ({ headers: { 'vendure-token': channelToken } }), [channelToken]);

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
                {page && <PageContextSync page={page} />}
                <CopilotChat
                    key={threadId}
                    messageView={KabooMessageView}
                    className="h-full"
                    labels={{
                        chatInputPlaceholder: `Ask about products, orders or customers in ${storeName}`,
                        welcomeMessageText: `Hi ${firstName || 'there'}! I can look things up in ${storeName} and make changes once you approve them.`,
                        chatDisclaimerText: 'The assistant can make mistakes. Every change waits for your approval.',
                    }}
                />
            </KabooProvider>
        </NavigateContext.Provider>
    );
}
