import '@copilotkit/react-core/v2/styles.css';
import '@pgege/kaboo-react/styles.css';
import { CopilotChat, useAgent, useAgentContext, UseAgentUpdate, useCopilotKit } from '@copilotkit/react-core/v2';
import { type ApprovalScope, KabooProvider, type PendingReference, useReferences } from '@pgege/kaboo-react';
import { KabooMessageView } from '@pgege/kaboo-react/copilotkit';
import { useEffect, useMemo } from 'react';
import { ApprovalCard } from '../../assistant/dashboard/approval-card';
import { MerchantToolCards, merchantToolRenderers, NavigateContext } from '../../assistant/dashboard/tool-cards';

export const BUILDER_RUNTIME_URL = '/api/copilotkit-merchant';

export interface BuilderChatProps {
    threadId: string;
    designId: string;
    designName: string;
    channelToken: string;
    storeName: string;
    storeCode: string;
    firstName?: string;
    previewPath: string;
    selection: { source: string; text: string } | null;
    references: PendingReference[];
    onReferencesTaken: () => void;
    onRunning: (running: boolean) => void;
    onSendReady: (send: (text: string) => void) => void;
    navigate: (path: string) => void;
}

const INTERRUPT_RENDERERS = { approval: ApprovalCard };
const APPROVAL_SCOPES: ApprovalScope[] = ['once', 'thread'];

function RunningSync({ onRunning }: { onRunning: (running: boolean) => void }) {
    const { agent } = useAgent({ agentId: 'merchant', updates: [UseAgentUpdate.OnRunStatusChanged] });
    useEffect(() => onRunning(agent.isRunning), [agent.isRunning, onRunning]);
    return null;
}

function ContextSync({ designId, designName, storeName, storeCode, firstName, previewPath, selection }: Pick<BuilderChatProps, 'designId' | 'designName' | 'storeName' | 'storeCode' | 'firstName' | 'previewPath' | 'selection'>) {
    useAgentContext({
        description:
            'Where the person is in the Storefront studio: the design this chat builds (its id, for GraphQL), the store, who they are, the page open in the preview, and the element they picked on it (its file and line)',
        value: {
            design: { id: designId, name: designName },
            store: { name: storeName, code: storeCode },
            person: { firstName },
            today: { date: new Date().toLocaleDateString('en-CA'), weekday: new Date().toLocaleDateString('en-US', { weekday: 'long' }), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
            preview: { path: previewPath, ...(selection ? { picked: { source: selection.source, text: selection.text } } : {}) },
        },
    });
    return null;
}

function SendBridge({ onReady }: { onReady: (send: (text: string) => void) => void }) {
    const { agent } = useAgent({ agentId: 'merchant' });
    const { copilotkit } = useCopilotKit();
    useEffect(() => {
        onReady(text => {
            agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: text });
            void copilotkit.runAgent({ agent });
        });
    }, [agent, copilotkit, onReady]);
    return null;
}

function ReferenceSync({ references, onTaken }: { references: PendingReference[]; onTaken: () => void }) {
    const { addReference } = useReferences();
    useEffect(() => {
        if (!references.length) return;
        for (const reference of references) addReference(reference);
        onTaken();
    }, [references, addReference, onTaken]);
    return null;
}

export default function BuilderChat(props: BuilderChatProps) {
    const { threadId, designId, designName, channelToken, storeName, firstName, navigate } = props;
    const copilotKitProps = useMemo(() => ({ headers: { 'vendure-token': channelToken }, properties: { design: designId } }), [channelToken, designId]);
    return (
        <NavigateContext.Provider value={navigate}>
            <KabooProvider
                runtimeUrl={BUILDER_RUNTIME_URL}
                agent="merchant"
                threadId={threadId}
                toolRenderers={merchantToolRenderers}
                interruptRenderers={INTERRUPT_RENDERERS}
                approvalScopes={APPROVAL_SCOPES}
                copilotKitProps={copilotKitProps}
            >
                <MerchantToolCards />
                <RunningSync onRunning={props.onRunning} />
                <ContextSync
                    designId={designId}
                    designName={designName}
                    storeName={storeName}
                    storeCode={props.storeCode}
                    firstName={firstName}
                    previewPath={props.previewPath}
                    selection={props.selection}
                />
                <ReferenceSync references={props.references} onTaken={props.onReferencesTaken} />
                <SendBridge onReady={props.onSendReady} />
                <CopilotChat
                    key={threadId}
                    messageView={KabooMessageView}
                    className="h-full"
                    labels={{
                        chatInputPlaceholder: `Describe what ${designName} should look like, or what to change`,
                        welcomeMessageText: `Hi ${firstName || 'there'}! I build ${designName} as real code: tell me what you want, and watch the preview change as I work.`,
                        chatDisclaimerText: 'The assistant can make mistakes. Every version can be restored, and nothing goes live until you publish.',
                    }}
                />
            </KabooProvider>
        </NavigateContext.Provider>
    );
}
