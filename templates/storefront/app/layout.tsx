import type { ReactNode } from 'react';
import { AnnouncementBar } from './blocks/AnnouncementBar';
import { Footer } from './blocks/Footer';
import { Header } from './blocks/Header';
import { CartSheet } from './components/cart-sheet';

export function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="bg-background sr-only z-50 p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <AnnouncementBar />
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
      <CartSheet />
    </div>
  );
}
