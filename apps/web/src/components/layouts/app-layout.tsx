import { ChevronDown, Store, User as UserIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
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
import { useBrand } from '@/features/brand/api'
import { orderKeys, useOpenOrders } from '@/features/orders/api'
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
  const orders = useOpenOrders()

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
        <DropdownMenuItem disabled={orders.pending} onSelect={orders.open}>
          Orders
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

function StoreMark() {
  const { store } = useStore()
  const logo = useBrand()?.logo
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
  const orders = useOpenOrders()
  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn('py-1 text-sm transition-colors hover:text-foreground', isActive ? 'text-foreground font-medium' : 'text-muted-foreground')
  const links = (
    <>
      <NavLink to={paths.app.shop.getHref()} className={navClass}>
        Shop
      </NavLink>
      <button type="button" onClick={orders.open} disabled={orders.pending} className={navClass({ isActive: false })}>
        {orders.label}
      </button>
    </>
  )

  return (
    <header className="bg-background/95 supports-[backdrop-filter]:bg-background/60 sticky top-0 z-40 border-b backdrop-blur">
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
  return (
    <footer className="border-t">
      <div className="container mx-auto px-4 py-4">
        <PrivacyChoicesButton />
      </div>
    </footer>
  )
}

export function AppLayout() {
  const { isAuthenticated } = useAuth()
  usePageViews()
  return (
    <CartDrawerProvider>
      <LiveUpdates />
      <div className="min-h-screen flex flex-col">
        <AppHeader />
        <main className="flex-1 container mx-auto px-4 py-8">
          <Outlet />
        </main>
        <AppFooter />
      </div>
      {isAuthenticated && (
        <Suspense fallback={null}>
          <ShopperChat />
        </Suspense>
      )}
    </CartDrawerProvider>
  )
}
