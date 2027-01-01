import { getKitConfig, usePrivacyChoices, useOrders, useShopper } from '@endofszn/storefront-kit';
import { useSyncExternalStore } from 'react';
import { Link } from 'react-router';

const LINKS: Array<{ label: string; to: string }> = [];

export function Footer() {
  const privacy = usePrivacyChoices();
  const orders = useOrders();
  const shopper = useShopper();
  const storeName = getKitConfig().storeName || 'Store';
  return (
    <footer className="mt-16 border-t">
      <div className="site grid gap-8 py-12 md:grid-cols-[2fr_1fr]">
        <div>
          <p className="font-display text-lg font-semibold">{storeName}</p>
        </div>
        <nav aria-label="Footer">
          <ul className="grid gap-2 text-sm">
            {LINKS.map(item => (
              <li key={item.to}>
                <Link to={item.to} className="text-muted-foreground hover:text-foreground">
                  {item.label}
                </Link>
              </li>
            ))}
            <li>
              {/* EndofSzn's order pages: the shopper's orders when signed in, Find my order otherwise. */}
              <button type="button" onClick={() => void orders.open()} disabled={orders.pending} className="text-muted-foreground hover:text-foreground">
                {shopper ? 'Your orders' : 'Find my order'}
              </button>
            </li>
            {privacy.available ? (
              <li>
                <button type="button" onClick={privacy.reopen} className="text-muted-foreground hover:text-foreground">
                  Privacy choices
                </button>
              </li>
            ) : null}
          </ul>
        </nav>
      </div>
      <p className="site text-muted-foreground pb-8 text-xs">
        © <Year />
        {storeName}
      </p>
    </footer>
  );
}

/**
 * This year, drawn once the page runs in the browser. Pages are built ahead of time, so a year written into them would
 * be the build's: around New Year it differs from the visitor's, and React stops with a hydration error.
 */
function Year() {
  // None while building and hydrating (the server snapshot), the browser's year right after.
  const year = useSyncExternalStore(
    () => () => undefined,
    () => new Date().getFullYear(),
    () => null,
  );
  return year ? <>{year} </> : null;
}
