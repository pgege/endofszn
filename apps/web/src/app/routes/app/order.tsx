import { ArrowLeft, ExternalLink, Truck } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { useTrack } from '@/features/analytics/analytics-provider'
import { variantLabel } from '@/features/cart/api'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { useCompleteCardPayment, useStorefrontCheckout } from '@/features/checkout/api'
import { orderStatusLabel, type PlacedOrder, shipmentsOf, useOrder } from '@/features/orders/api'
import { useAuth } from '@/lib/auth'
import { formatMoney } from '@/lib/shop-api'
import { formatDate } from '@/utils/format'

const STRIPE_RETURN_PARAMS = ['payment_intent', 'payment_intent_client_secret', 'redirect_status']

/**
 * Back from a payment that left the page (a bank's check): the store records the payment, charges it and places the
 * order. Stripe's webhook does the same, and recording is idempotent, so whichever arrives first wins.
 */
function useStripeReturn() {
  const [params, setParams] = useSearchParams()
  const complete = useCompleteCardPayment()
  const handled = useRef(false)
  const paymentIntentId = params.get('payment_intent')

  useEffect(() => {
    if (!paymentIntentId || handled.current) return
    handled.current = true
    const failed = params.get('redirect_status') === 'failed'
    const next = new URLSearchParams(params)
    STRIPE_RETURN_PARAMS.forEach(name => next.delete(name))
    if (failed) {
      setParams(next, { replace: true })
      toast.error('The payment didn’t go through. Try again from checkout.')
      return
    }
    complete.mutate(paymentIntentId, {
      onSuccess: outcome => {
        if (outcome.placed) next.set('placed', '1')
        else toast.error(outcome.message ?? 'The order couldn’t be placed, so your card wasn’t charged.')
        setParams(next, { replace: true })
      },
      onError: () => {
        setParams(next, { replace: true })
        toast.error('We couldn’t reach the store to finish your order. Don’t pay again: we’ll finish it, and email you.')
      },
    })
  }, [paymentIntentId, params, setParams, complete])

  return complete.isPending || !!paymentIntentId
}

export default function OrderPage() {
  const { code = '' } = useParams()
  const [params] = useSearchParams()
  const { isAuthenticated } = useAuth()
  const confirming = useStripeReturn()
  const token = params.get('token')
  const placed = params.get('placed') === '1'
  const { data: order, isLoading, error } = useOrder(code, { enabled: !confirming, token })
  const settings = useStorefrontCheckout().data?.settings
  const unpaid = order?.state === 'AddingItems' || order?.state === 'ArrangingPayment'
  useTrack('order_placed', placed && !!order && !unpaid, order?.code)

  return (
    <div className="space-y-6">
      {isAuthenticated ? (
        <Link to={paths.app.orders.getHref()} className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline">
          <ArrowLeft className="size-4" /> All orders
        </Link>
      ) : (
        <Link to={paths.app.root.getHref()} className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline">
          <ArrowLeft className="size-4" /> Continue shopping
        </Link>
      )}
      {confirming ? (
        <p className="text-muted-foreground">Confirming your payment…</p>
      ) : isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : error || !order ? (
        <div className="space-y-2">
          <p className="text-muted-foreground">We couldn’t find that order.</p>
          {!isAuthenticated && (
            <p className="text-sm">
              <Link to={paths.app.findOrder.getHref()} className="text-primary underline">
                Find it with your order number and email
              </Link>
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            {placed && !unpaid && (
              <div className="space-y-2 rounded-lg border p-4">
                <p className="text-lg font-semibold">Thank you for your order</p>
                <p className="text-muted-foreground text-sm">
                  {order.customer?.emailAddress
                    ? `We’ve emailed a confirmation to ${order.customer.emailAddress}, with a link to this page.`
                    : 'We’ve emailed you a confirmation with a link to this page.'}
                </p>
                {settings?.thankYouMessage && <p className="text-sm whitespace-pre-line">{settings.thankYouMessage}</p>}
                {(settings?.supportEmail || settings?.supportPhone) && (
                  <p className="text-muted-foreground text-sm">
                    Questions? {[settings.supportEmail, settings.supportPhone].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold">Order {order.code}</h1>
              <Badge variant="secondary">{orderStatusLabel(order)}</Badge>
            </div>
            {order.orderPlacedAt && <p className="text-muted-foreground text-sm">Placed {formatDate(order.orderPlacedAt)}</p>}
            {order.state === 'PaymentAuthorized' && (
              <p className="text-muted-foreground text-sm">Your bank is still confirming the payment. This page updates when it’s done.</p>
            )}
            {unpaid && (
              <p className="text-sm">
                This order isn’t paid yet.{' '}
                <Link to={paths.app.checkout.getHref()} className="text-primary underline">
                  Go to checkout
                </Link>
              </p>
            )}
            <ul className="divide-y rounded-md border">
              {order.lines.map(line => (
                <li key={line.id} className="flex items-center gap-4 p-3">
                  <ProductImage src={assetUrl(line.featuredAsset?.preview, 'thumb')} alt={line.productVariant.name} className="size-14 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{line.productVariant.product.name}</p>
                    <p className="text-muted-foreground text-xs">
                      {variantLabel(line)} · Qty {line.quantity}
                    </p>
                  </div>
                  <span className="text-sm tabular-nums">{formatMoney(line.linePrice, order.currencyCode)}</span>
                </li>
              ))}
            </ul>
            <Shipments order={order} />
          </div>
          <Card className="h-fit">
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Row label="Subtotal" value={formatMoney(order.subTotal, order.currencyCode)} />
              <Row label={order.shippingLines[0]?.shippingMethod.name ?? 'Shipping'} value={formatMoney(order.shipping, order.currencyCode)} />
              <Row label="Tax" value={formatMoney(order.totalWithTax - order.total, order.currencyCode)} />
              <Separator />
              <Row label="Total" value={formatMoney(order.totalWithTax, order.currencyCode)} strong />
              {order.shippingAddress?.streetLine1 && (
                <>
                  <Separator />
                  <div className="text-muted-foreground space-y-0.5">
                    <p className="text-foreground font-medium">Ships to</p>
                    <p>{order.shippingAddress.fullName}</p>
                    <p>{order.shippingAddress.streetLine1}</p>
                    {order.shippingAddress.streetLine2 && <p>{order.shippingAddress.streetLine2}</p>}
                    <p>
                      {[order.shippingAddress.city, order.shippingAddress.province, order.shippingAddress.postalCode]
                        .filter(Boolean)
                        .join(', ')}
                    </p>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}

/** Each shipment the store has made: its state and date, the carrier, the tracking number with a link, and what's in it. */
function Shipments({ order }: { order: PlacedOrder }) {
  const shipments = shipmentsOf(order)
  if (!shipments.length) return null
  return (
    <section aria-labelledby="shipments-heading" className="space-y-3">
      <h2 id="shipments-heading" className="text-lg font-semibold">
        {shipments.length === 1 ? 'Shipment' : 'Shipments'}
      </h2>
      <ul className="space-y-3">
        {shipments.map((shipment, index) => (
          <li key={shipment.id} className="space-y-3 rounded-md border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Truck className="text-muted-foreground size-4" aria-hidden />
              <p className="text-sm font-medium">{shipments.length > 1 ? `Shipment ${index + 1}` : 'Your shipment'}</p>
              <Badge variant="secondary">{shipment.label}</Badge>
              {shipment.state !== 'Pending' && <span className="text-muted-foreground text-xs">{formatDate(shipment.updatedAt)}</span>}
            </div>
            {(shipment.carrier || shipment.trackingNumber || shipment.trackingUrl) && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                {shipment.carrier && (
                  <>
                    <dt className="text-muted-foreground">Carrier</dt>
                    <dd>{shipment.carrier}</dd>
                  </>
                )}
                {shipment.trackingNumber && (
                  <>
                    <dt className="text-muted-foreground">Tracking number</dt>
                    <dd className="break-all tabular-nums">{shipment.trackingNumber}</dd>
                  </>
                )}
              </dl>
            )}
            {shipment.trackingUrl && (
              <Button asChild size="sm" variant="outline">
                <a href={shipment.trackingUrl} target="_blank" rel="noopener noreferrer">
                  Track your parcel <ExternalLink className="size-3.5" aria-hidden />
                </a>
              </Button>
            )}
            <ul className="text-muted-foreground space-y-0.5 text-sm">
              {shipment.lines.map(item => {
                const line = order.lines.find(candidate => candidate.id === item.orderLineId)
                if (!line) return null
                const variant = variantLabel(line)
                return (
                  <li key={item.orderLineId}>
                    {line.productVariant.product.name}
                    {variant && ` · ${variant}`} × {item.quantity}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'flex justify-between font-semibold' : 'flex justify-between'}>
      <span className={strong ? undefined : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
