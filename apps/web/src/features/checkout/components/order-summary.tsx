import { ChevronDown, Tag, X } from 'lucide-react'
import { FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Order, variantLabel } from '@/features/cart/api'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { CheckoutSettings, useApplyCoupon, useRemoveCoupon } from '@/features/checkout/api'
import { formatMoney } from '@/lib/shop-api'
import { cn } from '@/lib/utils'

type SummaryProps = { order: Order; settings: CheckoutSettings; shippingReady: boolean }

export function OrderSummary({ order, settings, shippingReady }: SummaryProps) {
  return (
    <div className="space-y-5">
      <ul className="space-y-4" aria-label="Items in your order">
        {order.lines.map(line => (
          <li key={line.id} className="flex items-center gap-4">
            <div className="relative shrink-0">
              <ProductImage src={assetUrl(line.featuredAsset?.preview, 'thumb')} alt="" className="size-16 rounded-md border" />
              <span className="bg-foreground/70 text-background absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full text-xs font-medium">
                <span className="sr-only">Quantity </span>
                {line.quantity}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{line.productVariant.product.name}</p>
              {variantLabel(line) && <p className="text-muted-foreground text-xs">{variantLabel(line)}</p>}
            </div>
            <span className="text-sm tabular-nums">{formatMoney(line.linePrice, order.currencyCode)}</span>
          </li>
        ))}
      </ul>
      {settings.discountCode !== 'HIDDEN' && <DiscountCode order={order} startOpen={settings.discountCode === 'OPEN'} />}
      <Totals order={order} shippingReady={shippingReady} />
    </div>
  )
}

export function Totals({ order, shippingReady }: { order: Order; shippingReady: boolean }) {
  const subtotal = order.lines.reduce((sum, line) => sum + line.linePrice, 0)
  const money = (amount: number) => formatMoney(amount, order.currencyCode)
  return (
    <dl className="space-y-2 text-sm">
      <Row label="Subtotal" value={money(subtotal)} />
      {order.discounts.map(discount => (
        <Row key={discount.description} label={discount.description} value={money(discount.amount)} />
      ))}
      <Row label="Shipping" value={shippingReady && order.shippingLines.length ? money(order.shipping) : 'Enter your address'} muted={!shippingReady} />
      <Row label="Tax" value={money(order.totalWithTax - order.total)} />
      <div className="flex items-baseline justify-between border-t pt-3">
        <dt className="text-base font-semibold">Total</dt>
        <dd className="text-lg font-semibold tabular-nums">
          <span className="text-muted-foreground mr-2 text-xs font-normal">{order.currencyCode}</span>
          {money(order.totalWithTax)}
        </dd>
      </div>
    </dl>
  )
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('tabular-nums', muted && 'text-muted-foreground')}>{value}</dd>
    </div>
  )
}

export function DiscountCode({ order, startOpen }: { order: Order; startOpen: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(startOpen)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  const apply = useApplyCoupon()
  const remove = useRemoveCoupon()

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setError(undefined)
    apply.mutate(code.trim(), { onSuccess: () => setCode(''), onError: err => setError(err.message) })
  }

  return (
    <div className="space-y-2">
      {order.couponCodes.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Discount codes">
          {order.couponCodes.map(applied => (
            <li key={applied} className="bg-muted inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium">
              <Tag className="size-3.5" />
              {applied}
              <button type="button" aria-label={`Remove ${applied}`} disabled={remove.isPending} onClick={() => remove.mutate(applied)} className="hover:text-foreground text-muted-foreground">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <form onSubmit={onSubmit} className="flex gap-2" noValidate>
          <label htmlFor={id} className="sr-only">
            Discount code
          </label>
          <Input
            id={id}
            value={code}
            placeholder="Discount code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={event => setCode(event.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            className="h-11 text-base sm:text-sm"
          />
          <Button type="submit" variant="outline" className="h-11" disabled={!code.trim() || apply.isPending}>
            {apply.isPending ? 'Applying…' : 'Apply'}
          </Button>
        </form>
      ) : (
        <button type="button" className="text-primary text-sm underline underline-offset-4" onClick={() => setOpen(true)}>
          Add discount code
        </button>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  )
}

export function MobileSummary({ order, settings, shippingReady }: SummaryProps) {
  const [open, setOpen] = useState(false)
  return (
    <div className="bg-muted/40 -mx-4 border-b px-4 lg:hidden">
      <button type="button" aria-expanded={open} className="flex min-h-12 w-full items-center justify-between py-3 text-sm" onClick={() => setOpen(current => !current)}>
        <span className="text-primary inline-flex items-center gap-1 font-medium">
          {open ? 'Hide order summary' : 'Show order summary'}
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
        </span>
        <span className="font-semibold tabular-nums">{formatMoney(order.totalWithTax, order.currencyCode)}</span>
      </button>
      {open && (
        <div className="pb-5">
          <OrderSummary order={order} settings={settings} shippingReady={shippingReady} />
        </div>
      )}
    </div>
  )
}
