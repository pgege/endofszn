import { Package } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { paths } from '@/config/paths'
import { orderStateLabel, useOrders } from '@/features/orders/api'
import { formatMoney } from '@/lib/shop-api'
import { formatDate } from '@/utils/format'

export default function OrdersPage() {
  const { data: orders, isLoading, error } = useOrders()

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Your orders</h1>
      {isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : !orders?.length ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Package />
            </EmptyMedia>
            <EmptyTitle>No orders yet</EmptyTitle>
            <EmptyDescription>Orders you place in this store show up here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Placed</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Items</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map(order => (
              <TableRow key={order.id}>
                <TableCell>
                  <Link to={paths.app.order.getHref(order.code)} className="font-medium hover:underline">
                    {order.code}
                  </Link>
                </TableCell>
                <TableCell>{order.orderPlacedAt ? formatDate(order.orderPlacedAt) : '—'}</TableCell>
                <TableCell>
                  <Badge variant="secondary">{orderStateLabel(order.state)}</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{order.totalQuantity}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(order.totalWithTax, order.currencyCode)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
