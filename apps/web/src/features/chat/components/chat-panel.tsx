import '@copilotkit/react-core/v2/styles.css'
import '@pgege/kaboo-react/styles.css'
import { CopilotChat } from '@copilotkit/react-core/v2'
import { KabooProvider, useAskUserTool } from '@pgege/kaboo-react'
import { KabooChatInput, KabooMessageView } from '@pgege/kaboo-react/copilotkit'
import { MessageCircle, SquarePen, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/lib/auth'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { useChatThread } from '../thread'
import { ShopperToolCards, shopperToolRenderers } from './tool-cards'

/** Questions are a tool the browser runs (kaboo-workflows client_tools: [ask_user]). */
function BrowserTools() {
  useAskUserTool()
  return null
}

function ChatPanel({ store, storeName, customerId, firstName }: { store: string; storeName: string; customerId: string; firstName: string }) {
  const [open, setOpen] = useState(false)
  const { threadId, startNewThread } = useChatThread(store, customerId)

  return (
    <KabooProvider
      runtimeUrl="/api/copilotkit"
      agent="shopper"
      threadId={threadId}
      toolRenderers={shopperToolRenderers}
      onInterruptError={(message) => toast.error(message)}
    >
      <ShopperToolCards />
      <BrowserTools />
      <section
        aria-label="Shopping assistant"
        className={cn(
          'bg-background fixed bottom-4 right-4 z-50 flex h-[min(640px,calc(100vh-6rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border shadow-2xl',
          !open && 'hidden',
        )}
      >
        <header className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <p className="font-semibold">Shopping assistant</p>
            <p className="text-muted-foreground text-xs">Ask about products, sizes or your cart at {storeName}</p>
          </div>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={startNewThread} aria-label="New conversation">
              <SquarePen className="size-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setOpen(false)} aria-label="Close assistant">
              <X className="size-4" />
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1">
          <CopilotChat
            key={threadId}
            messageView={KabooMessageView}
            input={KabooChatInput as never}
            className="h-full"
            labels={{
              chatInputPlaceholder: 'Ask about products, sizes or your cart',
              welcomeMessageText: `Hi ${firstName || 'there'}! I can find products, check sizes and stock, and add things to your cart.`,
              chatDisclaimerText: 'The assistant can make mistakes. Check your cart before you check out.',
            }}
          />
        </div>
      </section>
      {!open && (
        <Button size="lg" className="fixed bottom-4 right-4 z-50 rounded-full shadow-lg" onClick={() => setOpen(true)}>
          <MessageCircle className="size-5" />
          Ask the assistant
        </Button>
      )}
    </KabooProvider>
  )
}

export default function ShopperChat() {
  const { store } = useStore()
  const { user } = useAuth()
  if (!user) return null
  return (
    <ChatPanel
      key={`${store.code}:${user.id}`}
      store={store.code}
      storeName={store.name}
      customerId={user.id}
      firstName={user.firstName}
    />
  )
}
