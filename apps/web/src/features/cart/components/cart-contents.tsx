import { Check, Minus, Plus, ShoppingBag, Trash2, Truck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Textarea } from '@/components/ui/textarea'
import { paths } from '@/config/paths'
import { CartAddOn, CartSettings, Order, OrderLine, useAddToCart, useAdjustCartLine, useRemoveCartLine, variantLabel } from '@/features/cart/api'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { useSaveCheckoutFields, useStorefrontCheckout } from '@/features/checkout/api'
import { CheckoutElements, ExpressCheckout } from '@/features/checkout/components/express-checkout'
import { DiscountCode } from '@/features/checkout/components/order-summary'
import { useAuth } from '@/lib/auth'
import { formatMoney } from '@/lib/shop-api'

export type AddedItem = { name: string; variant: string }

export function AddedNotice({ item }: { item: AddedItem }) {
  return (
    <div role="status" className="bg-muted/50 flex items-center gap-2 rounded-lg px-3 py-2 text-sm">
      <Check className="text-primary size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">
        Added <span className="font-medium">{item.name}</span>
        {item.variant && <span className="text-muted-foreground"> · {item.variant}</span>}
      </span>
    </div>
  )
}

function CartLine({ line, currencyCode, onNavigate }: { line: OrderLine; currencyCode: string; onNavigate?: () => void }) {
  const adjust = useAdjustCartLine()
  const remove = useRemoveCartLine()
  const add = useAddToCart()
  const busy = adjust.isPending || remove.isPending
  const label = variantLabel(line)
  const name = line.productVariant.product.name
  const onError = (error: Error) => toast.error(error.message)

  const removeLine = () =>
    remove.mutate(
      { orderLineId: line.id },
      {
        onError,
        onSuccess: () =>
          toast(`Removed ${name}`, {
            duration: 8000,
            action: { label: 'Undo', onClick: () => add.mutate({ productVariantId: line.productVariant.id, quantity: line.quantity }, { onError }) },
          }),
      },
    )

  return (
    <li className="flex gap-3 py-4">
      <Link to={paths.app.product.getHref(line.productVariant.product.slug)} onClick={onNavigate} className="shrink-0" tabIndex={-1} aria-hidden="true">
        <ProductImage src={assetUrl(line.featuredAsset?.preview, 'thumb')} alt="" className="size-20 rounded-md" />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <Link to={paths.app.product.getHref(line.productVariant.product.slug)} onClick={onNavigate} className="truncate text-sm font-medium hover:underline">
            {name}
          </Link>
          <span className="text-sm font-medium tabular-nums">{formatMoney(line.linePrice, currencyCode)}</span>
        </div>
        {label && <span className="text-muted-foreground text-xs">{label}</span>}
        <div className="mt-1 flex items-center gap-2">
          <div className="flex items-center rounded-md border" role="group" aria-label={`Quantity of ${name}`}>
            <Button
              variant="ghost"
              size="icon"
              className="size-9"
              disabled={busy || line.quantity <= 1}
              aria-label="Decrease quantity"
              onClick={() => adjust.mutate({ orderLineId: line.id, quantity: line.quantity - 1 }, { onError })}
            >
              <Minus className="size-4" />
            </Button>
            <span className="w-8 text-center text-sm tabular-nums" aria-live="polite">
              {line.quantity}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-9"
              disabled={busy}
              aria-label="Increase quantity"
              onClick={() => adjust.mutate({ orderLineId: line.id, quantity: line.quantity + 1 }, { onError })}
            >
              <Plus className="size-4" />
            </Button>
          </div>
          <Button variant="ghost" size="icon" className="text-muted-foreground ml-auto size-9" disabled={busy} aria-label={`Remove ${name}`} onClick={removeLine}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
    </li>
  )
}

export function CartLines({ order, onNavigate }: { order: Order; onNavigate?: () => void }) {
  return (
    <ul className="divide-y" aria-label="Items in your cart">
      {order.lines.map(line => (
        <CartLine key={line.id} line={line} currencyCode={order.currencyCode} onNavigate={onNavigate} />
      ))}
    </ul>
  )
}

export function FreeShipping({ order, threshold }: { order: Order; threshold: number | null }) {
  if (threshold == null || threshold <= 0) return null
  const remaining = threshold - order.subTotal
  return (
    <div className="space-y-2" aria-live="polite">
      <p className="flex items-center gap-2 text-sm">
        <Truck className="text-primary size-4 shrink-0" aria-hidden="true" />
        {remaining > 0 ? (
          <span>
            Spend <span className="font-semibold">{formatMoney(remaining, order.currencyCode)}</span> more for free shipping
          </span>
        ) : (
          <span className="font-medium">You’ve got free shipping</span>
        )}
      </p>
      <Progress value={Math.min(100, (order.subTotal / threshold) * 100)} aria-label="Progress towards free shipping" />
    </div>
  )
}

export function AddOns({ addOns, label, onNavigate }: { addOns: CartAddOn[]; label: string; onNavigate?: () => void }) {
  const add = useAddToCart()
  if (!addOns.length) return null
  return (
    <section aria-labelledby="cart-add-ons" className="space-y-3">
      <h3 id="cart-add-ons" className="text-sm font-semibold">
        {label}
      </h3>
      <ul className="space-y-3">
        {addOns.map(addOn => (
          <li key={addOn.productId} className="flex items-center gap-3">
            <ProductImage src={assetUrl(addOn.featuredAsset?.preview, 'thumb')} alt="" className="size-14 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1">
              <Link to={paths.app.product.getHref(addOn.slug)} onClick={onNavigate} className="block truncate text-sm font-medium hover:underline">
                {addOn.name}
              </Link>
              <span className="text-muted-foreground text-xs tabular-nums">{formatMoney(addOn.price, addOn.currencyCode)}</span>
            </div>
            {addOn.productVariantId ? (
              <Button
                size="sm"
                variant="outline"
                disabled={add.isPending}
                aria-label={`Add ${addOn.name}`}
                onClick={() => add.mutate({ productVariantId: addOn.productVariantId as string, quantity: 1 }, { onError: error => toast.error(error.message) })}
              >
                Add
              </Button>
            ) : (
              <Button size="sm" variant="outline" asChild>
                <Link to={paths.app.product.getHref(addOn.slug)} onClick={onNavigate} aria-label={`Choose options for ${addOn.name}`}>
                  Choose
                </Link>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function CartExtras({ order, settings }: { order: Order; settings: CartSettings }) {
  const saveFields = useSaveCheckoutFields()
  const [noteOpen, setNoteOpen] = useState(!!order.customFields?.shopperNote)
  const [note, setNote] = useState(order.customFields?.shopperNote ?? '')
  if (!settings.orderNotes && !settings.discountCode) return null
  return (
    <div className="space-y-3">
      {settings.discountCode && <DiscountCode order={order} startOpen={false} />}
      {settings.orderNotes &&
        (noteOpen ? (
          <div className="space-y-2">
            <Label htmlFor="cart-note">Note for the store (optional)</Label>
            <Textarea
              id="cart-note"
              rows={2}
              maxLength={500}
              value={note}
              className="text-base sm:text-sm"
              onChange={event => setNote(event.target.value)}
              onBlur={() => saveFields.mutate({ shopperNote: note.trim() || null })}
            />
          </div>
        ) : (
          <button type="button" className="text-primary text-sm underline underline-offset-4" onClick={() => setNoteOpen(true)}>
            Add a note for the store
          </button>
        ))}
    </div>
  )
}

export function CartTotals({ order }: { order: Order }) {
  const subtotal = order.lines.reduce((sum, line) => sum + line.linePrice, 0)
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between">
        <dt className="text-muted-foreground">Subtotal</dt>
        <dd className="tabular-nums">{formatMoney(subtotal, order.currencyCode)}</dd>
      </div>
      {order.discounts.map(discount => (
        <div key={discount.description} className="flex justify-between">
          <dt className="text-muted-foreground">{discount.description}</dt>
          <dd className="tabular-nums">{formatMoney(discount.amount, order.currencyCode)}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between border-t pt-2">
        <dt className="font-semibold">Estimated total</dt>
        <dd className="text-base font-semibold tabular-nums">{formatMoney(order.subTotal, order.currencyCode)}</dd>
      </div>
      <p className="text-muted-foreground text-xs">Shipping and taxes are worked out at checkout.</p>
    </dl>
  )
}

export function CartActions({ order, settings, onCheckout }: { order: Order; settings: CartSettings; onCheckout: () => void }) {
  const { user } = useAuth()
  const checkout = useStorefrontCheckout()
  const config = checkout.data
  const wallets = settings.wallets && config?.payment.canTakeCards && config.settings.wallets
  return (
    <div className="space-y-3">
      <Button size="lg" className="h-12 w-full text-base" onClick={onCheckout}>
        Checkout
      </Button>
      {wallets && config && (
        <CheckoutElements order={order} config={config}>
          <ExpressCheckout order={order} config={config} user={user} onProblem={message => toast.error(message)} />
        </CheckoutElements>
      )}
      {settings.trustLine && <p className="text-muted-foreground text-center text-xs">{settings.trustLine}</p>}
    </div>
  )
}

export function EmptyCart({ settings, onNavigate }: { settings?: CartSettings; onNavigate?: () => void }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShoppingBag />
        </EmptyMedia>
        <EmptyTitle>Your cart is empty</EmptyTitle>
        <EmptyDescription>Browse the store, or ask the assistant to find something for you.</EmptyDescription>
      </EmptyHeader>
      <div className="flex flex-col items-center gap-2">
        <Button asChild>
          <Link to={paths.app.root.getHref()} onClick={onNavigate}>
            Continue shopping
          </Link>
        </Button>
        {(settings?.emptyCartLinks ?? []).map(link =>
          link.url.startsWith('/') ? (
            <Link key={link.url} to={link.url} onClick={onNavigate} className="text-primary text-sm underline underline-offset-4">
              {link.label}
            </Link>
          ) : (
            <a key={link.url} href={link.url} className="text-primary text-sm underline underline-offset-4">
              {link.label}
            </a>
          ),
        )}
      </div>
    </Empty>
  )
}
