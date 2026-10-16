import { ArrowLeft, Lock } from 'lucide-react'
import { Link, Outlet } from 'react-router-dom'
import { Logo } from '@/components/logo'
import { paths } from '@/config/paths'
import { useStore } from '@/lib/store'

export function CheckoutLayout() {
  const { store } = useStore()
  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b">
        <div className="container mx-auto flex h-16 items-center justify-between gap-4 px-4">
          <Link to={paths.app.root.getHref()} className="flex items-center gap-3">
            <Logo variant="icon" size="md" />
            <span className="font-semibold">{store.name}</span>
          </Link>
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm">
            <Lock className="size-4" /> Secure checkout
          </span>
        </div>
      </header>
      <main className="flex-1 container mx-auto px-4 py-8 space-y-6">
        <Link to={paths.app.root.getHref()} className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline">
          <ArrowLeft className="size-4" /> Back to the shop
        </Link>
        <Outlet />
      </main>
    </div>
  )
}
