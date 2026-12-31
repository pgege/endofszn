import { getKitConfig, useShopper } from '@endofszn/storefront-kit';
import { lazy, Suspense, useState } from 'react';

// The chat's code loads only for signed-in shoppers, so guests and prerendered pages never download it.
const AssistantChatPanel = lazy(() => import('./assistant-chat'));

/** The store's shopping assistant, for signed-in shoppers. Keep it in the layout; restyle `assistant-chat.tsx` freely. */
export function AssistantPanel() {
  const shopper = useShopper();
  const [open, setOpen] = useState(false);
  if (!shopper) return null;
  return (
    <Suspense fallback={null}>
      <AssistantChatPanel shopper={shopper} storeName={getKitConfig().storeName || 'this store'} open={open} onOpenChange={setOpen} />
    </Suspense>
  );
}
