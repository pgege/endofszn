import { ChevronDown, Store, User as UserIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Logo } from '@/components/logo'
import { paths } from '@/config/paths'
import { cartKeys } from '@/features/cart/api'
import { PrivacyChoicesButton, usePageViews } from '@/features/analytics/analytics-provider'
import { CartButton, CartDrawerProvider } from '@/features/cart/components/cart-drawer'
import { assetUrl, catalogKeys } from '@/features/catalog/api'
import { FRAMED, SELECT_MODE, useDesign } from '@/features/design/api'
import { DesignLink } from '@/features/design/components/design-link'
import { DesignSelection } from '@/features/design/components/design-selection'
import { orderKeys } from '@/features/orders/api'
import { useLiveEvents } from '@/hooks/use-live-events'
import { useSignOut } from '@/lib/api/auth'
import { useAuth, useSignIn } from '@/lib/auth'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

const ShopperChat = lazy(() => import('@/features/chat/components/chat-panel'))

function LiveUpdates() {
  const { store } = useStore()
  const { isAuthenticated } = useAuth()
  useLiveEvents('commerce', {
    enabled: isAuthenticated,
    params: { 'vendure-token': store.token },
    invalidates: {
      'cart.updated': [cartKeys.all],
      'order.updated': [cartKeys.all, orderKeys.all],
      'catalog.updated': [catalogKeys.all],
    },
  })
  return null
}

function StoreSwitcher() {
  const { store, stores } = useStore()
  if (stores.length < 2) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1" aria-label="Switch store">
          <Store className="size-4" />
          <span className="hidden sm:inline">Switch store</span>
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Local stores</DropdownMenuLabel>
        {stores.map(item => (
          <DropdownMenuItem key={item.code} asChild disabled={item.code === store.code}>
            <a href={`${item.url}/`}>{item.name}</a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AccountMenu() {
  const { user } = useAuth()
  const signIn = useSignIn()
  const signOut = useSignOut()

  if (!user) {
    return (
      <Button size="sm" onClick={() => signIn()}>
        Sign in
      </Button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Account">
          <UserIcon className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="font-medium">{`${user.firstName} ${user.lastName}`.trim() || 'Your account'}</p>
          <p className="text-muted-foreground truncate text-xs">{user.emailAddress}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to={paths.app.orders.getHref()}>Orders</Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={signOut.isPending}
          onSelect={() => signOut.mutate()}
        >
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PreviewBanner() {
  const { preview, number } = useDesign()
  const { pathname } = useLocation()
  if (!preview || FRAMED) return null
  return (
    <div role="status" className="bg-foreground text-background text-sm">
      <div className="container mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
        <span>Previewing design revision {number}. Shoppers still see the live design.</span>
        <a href={pathname} className="font-medium underline underline-offset-4">
          Exit preview
        </a>
      </div>
    </div>
  )
}

function Announcement() {
  const { design } = useDesign()
  const announcement = design.header.announcement
  if (!announcement) return null
  return (
    <div data-design-part="announcement" className="bg-primary text-primary-foreground px-4 py-2 text-center text-sm font-medium">
      {announcement.link ? (
        <DesignLink href={announcement.link} className="underline-offset-4 hover:underline">
          {announcement.text}
        </DesignLink>
      ) : (
        announcement.text
      )}
    </div>
  )
}

function StoreMark() {
  const { store } = useStore()
  const { design, asset } = useDesign()
  const logo = asset(design.header.logo)
  if (logo) {
    return <img src={assetUrl(logo.preview, 'small') ?? undefined} alt={store.name} className="h-8 w-auto max-w-40 object-contain" />
  }
  return (
    <>
      <Logo variant="icon" size="md" />
      <span className="font-semibold">{store.name}</span>
    </>
  )
}

function AppHeader() {
  const { isAuthenticated } = useAuth()
  const { design } = useDesign()
  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn('py-1 text-sm transition-colors hover:text-foreground', isActive ? 'text-foreground font-medium' : 'text-muted-foreground')
  const links = (
    <>
      <NavLink to={paths.app.shop.getHref()} className={navClass}>
        Shop
      </NavLink>
      {design.header.links.map(item =>
        item.link.startsWith('/') ? (
          <NavLink key={`${item.label}-${item.link}`} to={item.link} className={navClass}>
            {item.label}
          </NavLink>
        ) : (
          <DesignLink key={`${item.label}-${item.link}`} href={item.link} className="text-muted-foreground hover:text-foreground py-1 text-sm transition-colors">
            {item.label}
          </DesignLink>
        ),
      )}
      <NavLink to={isAuthenticated ? paths.app.orders.getHref() : paths.app.findOrder.getHref()} className={navClass}>
        {isAuthenticated ? 'Orders' : 'Find my order'}
      </NavLink>
    </>
  )

  return (
    <header data-design-part="header" className="bg-background/95 supports-[backdrop-filter]:bg-background/60 sticky top-0 z-40 border-b backdrop-blur">
      <div className="container mx-auto px-4">
        <div className="flex h-16 items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link to={paths.app.root.getHref()} className="flex items-center gap-3">
              <StoreMark />
            </Link>
            <nav aria-label="Main" className="hidden items-center gap-4 sm:flex">
              {links}
            </nav>
          </div>
          <div className="flex items-center gap-1">
            <StoreSwitcher />
            <CartButton />
            <AccountMenu />
          </div>
        </div>
        <nav aria-label="Main" className="-mt-2 flex gap-5 overflow-x-auto pb-2 whitespace-nowrap sm:hidden">
          {links}
        </nav>
      </div>
    </header>
  )
}

function AppFooter() {
  const { store } = useStore()
  const { design } = useDesign()
  const { text, links } = design.footer
  return (
    <footer className="border-t">
      {(text || links.length > 0) && (
        <div data-design-part="footer" className="container mx-auto flex flex-col gap-6 px-4 pt-10 sm:flex-row sm:justify-between">
          <div className="max-w-sm space-y-2">
            <p className="font-semibold">{store.name}</p>
            {text && <p className="text-muted-foreground text-sm text-pretty">{text}</p>}
          </div>
          {links.length > 0 && (
            <nav aria-label="Footer">
              <ul className="grid grid-cols-2 gap-x-10 gap-y-2 text-sm">
                {links.map(item => (
                  <li key={`${item.label}-${item.link}`}>
                    <DesignLink href={item.link} className="text-muted-foreground hover:text-foreground transition-colors">
                      {item.label}
                    </DesignLink>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      )}
      <div className="container mx-auto px-4 py-4">
        <PrivacyChoicesButton />
      </div>
    </footer>
  )
}

export function AppLayout() {
  const { isAuthenticated } = useAuth()
  const { ready } = useDesign()
  usePageViews(ready)
  return (
    <CartDrawerProvider>
      <LiveUpdates />
      <DesignSelection />
      <div className="min-h-screen flex flex-col">
        <PreviewBanner />
        <Announcement />
        <AppHeader />
        <main className="flex-1 container mx-auto px-4 py-8">
          <Outlet />
        </main>
        <AppFooter />
      </div>
      {isAuthenticated && !SELECT_MODE && (
        <Suspense fallback={null}>
          <ShopperChat />
        </Suspense>
      )}
    </CartDrawerProvider>
  )
}
