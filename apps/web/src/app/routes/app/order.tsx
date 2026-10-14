import { ArrowLeft } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { variantLabel } from '@/features/cart/api'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { orderStateLabel, useOrder } from '@/features/orders/api'
import { formatMoney } from '@/lib/shop-api'
import { formatDate } from '@/utils/format'

export default function OrderPage() {
  const { code = '' } = useParams()
  const { data: order, isLoading, error } = useOrder(code)

  return (
    <div className="space-y-6">
      <Link to={paths.app.orders.getHref()} className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline">
        <ArrowLeft className="size-4" /> All orders
      </Link>
      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : !order ? (
        <p className="text-muted-foreground">We couldn’t find that order.</p>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold">Order {order.code}</h1>
              <Badge variant="secondary">{orderStateLabel(order.state)}</Badge>
            </div>
            {order.orderPlacedAt && <p className="text-muted-foreground text-sm">Placed {formatDate(order.orderPlacedAt)}</p>}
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
