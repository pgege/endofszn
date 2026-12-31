import { AssistantChat, AssistantProvider, useAssistant, type AssistantProduct } from '@endofszn/storefront-kit/assistant';
import type { Shopper } from '@endofszn/storefront-kit';
import { MessageCircle, SquarePen, X } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from './ui/button';

function Product({ product }: { product: AssistantProduct }) {
  return (
    <Link to={product.href} className="group block">
      <div className="bg-muted overflow-hidden rounded-md">
        {product.image ? <img src={product.image} alt="" className="aspect-square w-full object-cover" /> : <div className="aspect-square w-full" />}
      </div>
      <p className="mt-2 text-sm font-medium">{product.name}</p>
      <p className="text-muted-foreground text-xs">{product.inStock ? product.price : 'Sold out'}</p>
    </Link>
  );
}

function Header({ storeName, onClose }: { storeName: string; onClose: () => void }) {
  const { newConversation } = useAssistant();
  return (
    <header className="flex items-center justify-between border-b px-4 py-3">
      <div>
        <p className="font-semibold">Shopping assistant</p>
        <p className="text-muted-foreground text-xs">Ask about products, sizes or your cart at {storeName}</p>
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" size="icon" onClick={newConversation} aria-label="New conversation">
          <SquarePen className="size-4" />
        </Button>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close assistant">
          <X className="size-4" />
        </Button>
      </div>
    </header>
  );
}

/** The store's shopping assistant in a corner panel. Loaded only for signed-in shoppers (see `assistant-panel.tsx`). */
export default function AssistantChatPanel({ shopper, storeName, open, onOpenChange }: { shopper: Shopper; storeName: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <AssistantProvider shopper={shopper} renderProduct={product => <Product product={product} />}>
      <section
        aria-label="Shopping assistant"
        hidden={!open}
        className="bg-background fixed right-4 bottom-4 z-50 flex h-[min(640px,calc(100dvh-6rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border shadow-2xl"
      >
        <Header storeName={storeName} onClose={() => onOpenChange(false)} />
        <div className="min-h-0 flex-1">
          <AssistantChat className="h-full" />
        </div>
      </section>
      {open ? null : (
        <Button size="lg" className="fixed right-4 bottom-4 z-50 rounded-full shadow-lg" onClick={() => onOpenChange(true)}>
          <MessageCircle className="size-5" />
          Ask the assistant
        </Button>
      )}
    </AssistantProvider>
  );
}
