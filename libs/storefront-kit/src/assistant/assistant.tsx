import '@copilotkit/react-core/v2/styles.css';
import '@pgege/kaboo-react/styles.css';
import { CopilotChat } from '@copilotkit/react-core/v2';
import { KabooProvider, useAskUserTool } from '@pgege/kaboo-react';
import { KabooChatInput, KabooMessageView } from '@pgege/kaboo-react/copilotkit';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiUrl, getKitConfig } from '../config.js';
import type { Shopper } from '../account/shopper.js';
import { AssistantToolCards, assistantToolRenderers, ProductRenderer, type AssistantProduct } from './tool-cards.js';

export type { AssistantProduct };

type ThreadRecord = { id: string; archived?: boolean; updatedAt: string };

function newThreadId(owner: string): string {
  return `${owner}:${crypto.randomUUID()}`;
}

/** The shopper's latest conversation in this store, or a new one; "New conversation" starts another. */
function useThread(owner: string) {
  const [fresh] = useState(() => newThreadId(owner));
  const [threadId, setThreadId] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    fetch(apiUrl('/api/copilotkit/threads?agentId=shopper'), { credentials: 'include' })
      .then(response => (response.ok ? (response.json() as Promise<{ threads?: ThreadRecord[] }>) : { threads: [] }))
      .catch(() => ({ threads: [] as ThreadRecord[] }))
      .then(body => {
        if (!current) return;
        const latest = (body.threads ?? [])
          .filter(thread => thread.id.startsWith(`${owner}:`) && !thread.archived)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id;
        setThreadId(previous => previous ?? latest ?? fresh);
      });
    return () => {
      current = false;
    };
  }, [owner, fresh]);
  const startNew = useCallback(() => setThreadId(newThreadId(owner)), [owner]);
  return { threadId, startNew };
}

type AssistantContext = { threadId: string; newConversation: () => void; shopper: Shopper };

const Context = createContext<AssistantContext | null>(null);

/** Questions are a tool the browser runs (the agent's client tool ask_user). */
function BrowserTools() {
  useAskUserTool();
  return null;
}

/**
 * The store's shopping assistant for a signed-in shopper: the same agent as everywhere in EndofSzn, acting only with
 * the shopper's permissions. It finds products, checks stock and changes the cart (the kit's cart refreshes after).
 * Put `AssistantChat` inside, in a panel of the design's own.
 */
export function AssistantProvider({
  shopper,
  renderProduct,
  onError,
  children,
}: {
  shopper: Shopper;
  /** How a product the assistant found is shown (a link to /products/<slug>); a plain card when not given. */
  renderProduct?: (product: AssistantProduct) => ReactNode;
  /** Shown when the shopper's answer to a question couldn't be sent. */
  onError?: (message: string) => void;
  children: ReactNode;
}) {
  const { threadId, startNew } = useThread(`${getKitConfig().store}:${shopper.id}`);
  const value = useMemo(() => (threadId ? { threadId, newConversation: startNew, shopper } : null), [threadId, startNew, shopper]);
  if (!value) return null;
  return (
    <Context.Provider value={value}>
      <ProductRenderer.Provider value={renderProduct ?? null}>
        <KabooProvider
          runtimeUrl={apiUrl('/api/copilotkit')}
          agent="shopper"
          threadId={value.threadId}
          toolRenderers={assistantToolRenderers}
          onInterruptError={message => (onError ? onError(message) : console.error(message))}
        >
          <AssistantToolCards />
          <BrowserTools />
          {children}
        </KabooProvider>
      </ProductRenderer.Provider>
    </Context.Provider>
  );
}

/** The conversation, its messages and its input; it fills the element it's in. */
export function AssistantChat({
  className,
  placeholder = 'Ask about products, sizes or your cart',
  welcome,
  disclaimer = 'The assistant can make mistakes. Check your cart before you check out.',
}: {
  className?: string;
  placeholder?: string;
  /** The first message; it greets the shopper by name by default. */
  welcome?: string;
  disclaimer?: string;
}) {
  const { threadId, shopper } = useAssistant();
  return (
    <CopilotChat
      key={threadId}
      messageView={KabooMessageView}
      input={KabooChatInput as never}
      className={className}
      labels={{
        chatInputPlaceholder: placeholder,
        welcomeMessageText: welcome ?? `Hi ${shopper.firstName || 'there'}! I can find products, check sizes and stock, and add things to your cart.`,
        chatDisclaimerText: disclaimer,
      }}
    />
  );
}

/** The conversation's controls, for a design's panel: "New conversation". */
export function useAssistant(): AssistantContext {
  const value = useContext(Context);
  if (!value) throw new Error('useAssistant is used inside AssistantProvider');
  return value;
}
