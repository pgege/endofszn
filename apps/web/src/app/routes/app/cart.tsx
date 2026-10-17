import { useNavigate } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { useCart, useStorefrontCart } from '@/features/cart/api'
import { AddOns, CartActions, CartExtras, CartLines, CartTotals, EmptyCart, FreeShipping } from '@/features/cart/components/cart-contents'

export default function CartPage() {
  const cart = useCart()
  const storefront = useStorefrontCart()
  const navigate = useNavigate()
  const settings = storefront.data?.settings

  if (cart.isLoading) {
    return <Skeleton className="h-96 w-full" />
  }
  const order = cart.data
  if (!order || order.lines.length === 0) {
    return (
      <div className="py-10">
        <EmptyCart settings={settings} />
      </div>
    )
  }
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Your cart</h1>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-8">
          <CartLines order={order} />
          {settings && <AddOns addOns={storefront.data?.addOns ?? []} label={settings.addOnLabel} />}
        </div>
        <aside aria-label="Cart summary" className="h-fit space-y-5 rounded-xl border p-6 lg:sticky lg:top-24">
          <FreeShipping order={order} threshold={storefront.data?.freeShippingThreshold ?? null} />
          {settings && <CartExtras order={order} settings={settings} />}
          <CartTotals order={order} />
          {settings && <CartActions order={order} settings={settings} onCheckout={() => navigate(paths.app.checkout.getHref())} />}
        </aside>
      </div>
    </div>
  )
}
