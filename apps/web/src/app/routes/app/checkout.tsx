import { Link } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { useTrack } from '@/features/analytics/analytics-provider'
import { useCart } from '@/features/cart/api'
import { useCheckoutPreview, useStorefrontCheckout } from '@/features/checkout/api'
import { PlainCheckout, StripeCheckout } from '@/features/checkout/components/checkout-form'
import { useAuth } from '@/lib/auth'

function CheckoutSkeleton() {
  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_400px]" aria-busy="true" aria-label="Loading checkout">
      <div className="space-y-8">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
      <Skeleton className="hidden h-96 w-full lg:block" />
    </div>
  )
}

export default function CheckoutPage() {
  const { user, isLoading } = useAuth()
  const cart = useCart()
  const config = useStorefrontCheckout()
  const preview = useCheckoutPreview()
  useTrack('checkout_started', !!cart.data?.lines.length, cart.data?.code)

  if (isLoading || cart.isLoading || config.isLoading) {
    return <CheckoutSkeleton />
  }
  const order = cart.data
  if (!order || order.lines.length === 0) {
    return (
      <div className="mx-auto max-w-md space-y-3 py-16 text-center">
        <h1 className="text-2xl font-bold">Your cart is empty</h1>
        <p className="text-muted-foreground">
          <Link to={paths.app.root.getHref()} className="text-primary underline underline-offset-4">
            Continue shopping
          </Link>
        </p>
      </div>
    )
  }
  if (!config.data) {
    return <p className="text-destructive text-sm">The checkout couldn’t load. Refresh the page to try again.</p>
  }
  return (
    <>
      <h1 className="sr-only">Checkout</h1>
      {preview.data && (
        <p role="status" className="mb-6 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          This is a preview of a design: checkout stops before payment, and nothing is charged.
        </p>
      )}
      {config.data.payment.publishableKey ? (
        <StripeCheckout order={order} config={config.data} user={user} />
      ) : (
        <PlainCheckout order={order} config={config.data} user={user} />
      )}
    </>
  )
}
