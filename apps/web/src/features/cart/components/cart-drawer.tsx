import { ShoppingBag } from 'lucide-react'
import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { paths } from '@/config/paths'
import { useCart, useStorefrontCart } from '../api'
import { AddedItem, AddedNotice, AddOns, CartActions, CartExtras, CartLines, CartTotals, EmptyCart, FreeShipping } from './cart-contents'

type CartDrawerValue = { open: boolean; setOpen: (open: boolean) => void; added: (item: AddedItem) => void }

const CartDrawerContext = createContext<CartDrawerValue | null>(null)

export function CartDrawerProvider({ children }: { children: ReactNode }) {
  const [open, setOpenState] = useState(false)
  const [lastAdded, setLastAdded] = useState<AddedItem>()
  const storefront = useStorefrontCart()
  const navigate = useNavigate()
  const onAdd = storefront.data?.settings.onAdd ?? 'OPEN_DRAWER'
  const pageOnly = storefront.data?.settings.mode === 'PAGE'
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next)
    if (!next) setLastAdded(undefined)
  }, [])
  const added = useCallback(
    (item: AddedItem) => {
      if (onAdd === 'OPEN_DRAWER' && !pageOnly) {
        setLastAdded(item)
        setOpenState(true)
      } else if (onAdd !== 'NOTHING') {
        toast.success(`Added ${item.name}`, {
          description: item.variant || undefined,
          action: { label: 'View cart', onClick: () => (pageOnly ? navigate(paths.app.cart.getHref()) : setOpenState(true)) },
        })
      }
    },
    [onAdd, pageOnly, navigate],
  )
  const value = useMemo(() => ({ open, setOpen, added }), [open, setOpen, added])
  return (
    <CartDrawerContext.Provider value={value}>
      {children}
      <CartDrawer open={open} onOpenChange={setOpen} lastAdded={lastAdded} />
    </CartDrawerContext.Provider>
  )
}

export function useCartDrawer() {
  const value = useContext(CartDrawerContext)
  if (!value) {
    throw new Error('useCartDrawer must be used inside CartDrawerProvider')
  }
  return value
}

export function CartButton() {
  const { setOpen } = useCartDrawer()
  const { data: cart } = useCart()
  const storefront = useStorefrontCart()
  const count = cart?.totalQuantity ?? 0
  const label = count ? `Open cart, ${count} item${count === 1 ? '' : 's'}` : 'Open cart'
  const badge = count > 0 && (
    <span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-medium">
      {count}
    </span>
  )
  if (storefront.data?.settings.mode === 'PAGE') {
    return (
      <Button variant="ghost" size="icon" className="relative" asChild>
        <Link to={paths.app.cart.getHref()} aria-label={label}>
          <ShoppingBag className="size-5" />
          {badge}
        </Link>
      </Button>
    )
  }
  return (
    <Button variant="ghost" size="icon" className="relative" onClick={() => setOpen(true)} aria-label={label}>
      <ShoppingBag className="size-5" />
      {badge}
    </Button>
  )
}

function CartDrawer({ open, onOpenChange, lastAdded }: { open: boolean; onOpenChange: (open: boolean) => void; lastAdded?: AddedItem }) {
  const { data: cart } = useCart()
  const storefront = useStorefrontCart()
  const navigate = useNavigate()
  const settings = storefront.data?.settings
  const close = () => onOpenChange(false)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="flex w-full flex-col gap-0 outline-none sm:max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.currentTarget as HTMLElement).focus()
        }}
      >
        <SheetHeader className="border-b">
          <SheetTitle>Your cart</SheetTitle>
          <SheetDescription>
            {cart?.totalQuantity ? `${cart.totalQuantity} item${cart.totalQuantity === 1 ? '' : 's'}` : 'Nothing here yet'}
          </SheetDescription>
        </SheetHeader>
        {!cart || cart.lines.length === 0 ? (
          <EmptyCart settings={settings} onNavigate={close} />
        ) : (
          <>
            <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
              {lastAdded && <AddedNotice item={lastAdded} />}
              <FreeShipping order={cart} threshold={storefront.data?.freeShippingThreshold ?? null} />
              <CartLines order={cart} onNavigate={close} />
              {settings && <AddOns addOns={storefront.data?.addOns ?? []} label={settings.addOnLabel} onNavigate={close} />}
              {settings && <CartExtras order={cart} settings={settings} />}
            </div>
            <SheetFooter className="gap-3 border-t">
              <CartTotals order={cart} />
              {settings && (
                <CartActions
                  order={cart}
                  settings={settings}
                  onCheckout={() => {
                    close()
                    navigate(paths.app.checkout.getHref())
                  }}
                />
              )}
              {settings?.mode === 'BOTH' && (
                <>
                  <Separator />
                  <Link to={paths.app.cart.getHref()} onClick={close} className="text-primary text-center text-sm underline underline-offset-4">
                    View cart
                  </Link>
                </>
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
