import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { createContext, ReactNode, useContext, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { paths } from '@/config/paths'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { formatMoney } from '@/lib/shop-api'
import { OrderLine, useAdjustCartLine, useCart, useRemoveCartLine, variantLabel } from '../api'

const CartDrawerContext = createContext<{ open: boolean; setOpen: (open: boolean) => void } | null>(null)

export function CartDrawerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <CartDrawerContext.Provider value={{ open, setOpen }}>
      {children}
      <CartDrawer open={open} onOpenChange={setOpen} />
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
  const count = cart?.totalQuantity ?? 0
  return (
    <Button variant="ghost" size="icon" className="relative" onClick={() => setOpen(true)} aria-label="Open cart">
      <ShoppingBag className="size-5" />
      {count > 0 && (
        <span className="bg-primary text-primary-foreground absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-medium">
          {count}
        </span>
      )}
    </Button>
  )
}

function CartLine({ line, currencyCode }: { line: OrderLine; currencyCode: string }) {
  const adjust = useAdjustCartLine()
  const remove = useRemoveCartLine()
  const busy = adjust.isPending || remove.isPending
  const onError = (error: Error) => toast.error(error.message)
  const label = variantLabel(line)

  return (
    <li className="flex gap-3 py-3">
      <ProductImage src={assetUrl(line.featuredAsset?.preview, 'thumb')} alt={line.productVariant.name} className="size-16 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link
          to={paths.app.product.getHref(line.productVariant.product.slug)}
          className="truncate text-sm font-medium hover:underline"
        >
          {line.productVariant.product.name}
        </Link>
        {label && <span className="text-muted-foreground text-xs">{label}</span>}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            aria-label="Decrease quantity"
            onClick={() =>
              line.quantity > 1
                ? adjust.mutate({ orderLineId: line.id, quantity: line.quantity - 1 }, { onError })
                : remove.mutate({ orderLineId: line.id }, { onError })
            }
          >
            <Minus className="size-3.5" />
          </Button>
          <span className="w-6 text-center text-sm tabular-nums">{line.quantity}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            aria-label="Increase quantity"
            onClick={() => adjust.mutate({ orderLineId: line.id, quantity: line.quantity + 1 }, { onError })}
          >
            <Plus className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto"
            disabled={busy}
            aria-label="Remove item"
            onClick={() => remove.mutate({ orderLineId: line.id }, { onError })}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
      <span className="text-sm font-medium tabular-nums">{formatMoney(line.linePrice, currencyCode)}</span>
    </li>
  )
}

function CartDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: cart } = useCart()
  const navigate = useNavigate()
  const lines = cart?.lines ?? []

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Your cart</SheetTitle>
          <SheetDescription>
            {cart?.totalQuantity ? `${cart.totalQuantity} item${cart.totalQuantity === 1 ? '' : 's'}` : 'Nothing here yet'}
          </SheetDescription>
        </SheetHeader>
        {lines.length === 0 || !cart ? (
          <Empty className="flex-1">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShoppingBag />
              </EmptyMedia>
              <EmptyTitle>Your cart is empty</EmptyTitle>
              <EmptyDescription>Browse the store or ask the assistant to find something for you.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <ul className="flex-1 divide-y overflow-y-auto px-4">
              {lines.map(line => (
                <CartLine key={line.id} line={line} currencyCode={cart.currencyCode} />
              ))}
            </ul>
            <SheetFooter className="gap-3">
              <Separator />
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-medium tabular-nums">{formatMoney(cart.subTotal, cart.currencyCode)}</span>
              </div>
              <p className="text-muted-foreground text-xs">Shipping and taxes are calculated at checkout.</p>
              <Button
                onClick={() => {
                  onOpenChange(false)
                  navigate(paths.app.checkout.getHref())
                }}
              >
                Checkout
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
