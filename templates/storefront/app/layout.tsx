import type { ReactNode } from 'react';
import { Footer } from './blocks/Footer';
import { Header } from './blocks/Header';
import { AssistantPanel } from './components/assistant-panel';
import { CartSheet } from './components/cart-sheet';

export function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="bg-background sr-only z-50 p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
      <CartSheet />
      <AssistantPanel />
    </div>
  );
}
