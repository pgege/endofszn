import { ArrowLeft } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { useTrack } from '@/features/analytics/analytics-provider'
import { variantLabel } from '@/features/cart/api'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { useRecordPayment, useStorefrontCheckout } from '@/features/checkout/api'
import { orderStatusLabel, useOrder } from '@/features/orders/api'
import { useAuth } from '@/lib/auth'
import { formatMoney } from '@/lib/shop-api'
import { formatDate } from '@/utils/format'

const STRIPE_RETURN_PARAMS = ['payment_intent', 'payment_intent_client_secret', 'redirect_status', 'pay']

function useStripeReturn() {
  const [params, setParams] = useSearchParams()
  const record = useRecordPayment()
  const handled = useRef(false)
  const paymentIntentId = params.get('payment_intent')
  const method = params.get('pay')

  useEffect(() => {
    if (!paymentIntentId || !method || handled.current) return
    handled.current = true
    const failed = params.get('redirect_status') === 'failed'
    const next = new URLSearchParams(params)
    STRIPE_RETURN_PARAMS.forEach(name => next.delete(name))
    if (failed) {
      setParams(next, { replace: true })
      toast.error('The payment didn’t go through. Try again from checkout.')
      return
    }
    next.set('placed', '1')
    setParams(next, { replace: true })
    record.mutate({ method, paymentIntentId }, { onError: error => toast.error(error.message) })
  }, [paymentIntentId, method, params, setParams, record])

  return record.isPending || (!!paymentIntentId && !!method)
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

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'flex justify-between font-semibold' : 'flex justify-between'}>
      <span className={strong ? undefined : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
