import { ContentImage, getKitConfig, useCart, useContent } from '@endofszn/storefront-kit';
import { Menu, ShoppingBag, X } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink } from 'react-router';

export function Header() {
  const { site, navigation } = useContent();
  const cart = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const storeName = getKitConfig().storeName || 'Store';
  return (
    <header className="bg-background/95 sticky top-0 z-40 border-b backdrop-blur">
      <div className="site flex h-16 items-center gap-6">
        <button
          type="button"
          className="-ml-2 p-2 md:hidden"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(open => !open)}
        >
          {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
        <Link to="/" className="font-display text-lg font-semibold tracking-tight">
          {site.logo.preview ? <ContentImage field="site.logo" widths={[160, 320]} sizes="160px" className="h-8 w-auto" /> : storeName}
        </Link>
        <nav aria-label="Main" className="hidden flex-1 gap-6 md:flex">
          {navigation.links.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `text-sm ${isActive ? 'font-medium' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <button
          type="button"
          onClick={cart.open}
          className="relative ml-auto p-2"
          aria-label={`Cart, ${cart.totalQuantity} ${cart.totalQuantity === 1 ? 'item' : 'items'}`}
        >
          <ShoppingBag className="size-5" />
          {cart.totalQuantity ? (
            <span className="bg-foreground text-background absolute -top-0.5 -right-0.5 grid size-5 place-items-center rounded-full text-[11px] font-medium">
              {cart.totalQuantity}
            </span>
          ) : null}
        </button>
      </div>
      {menuOpen ? (
        <nav aria-label="Mobile" className="border-t md:hidden">
          <ul className="site flex flex-col py-2">
            {navigation.links.map(item => (
              <li key={item.to}>
                <NavLink to={item.to} onClick={() => setMenuOpen(false)} className="block py-3 text-base">
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </header>
  );
}
