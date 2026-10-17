import { useMutation, useQuery } from '@tanstack/react-query'
import { Order, ORDER_FIELDS } from '@/features/cart/api'
import { useStore } from '@/lib/store'

export type OrderStatusLink = { code: string; token: string; expiresAt: string }

export type OrderSummary = {
  id: string
  code: string
  state: string
  orderPlacedAt: string | null
  totalQuantity: number
  totalWithTax: number
  currencyCode: string
}

const MY_ORDERS = `
  query MyOrders {
    activeCustomer {
      orders(options: { sort: { orderPlacedAt: DESC }, filter: { active: { eq: false } }, take: 50 }) {
        items { id code state orderPlacedAt totalQuantity totalWithTax currencyCode }
      }
    }
  }
`

const ORDER_BY_CODE = `query OrderByCode($code: String!) { orderByCode(code: $code) { ${ORDER_FIELDS} } }`

const ORDER_STATUS = `query OrderStatus($code: String!, $token: String!) { orderStatus(code: $code, token: $token) { ${ORDER_FIELDS} } }`

const ORDER_STATUS_LINK = `
  query OrderStatusLink($code: String!, $emailAddress: String!) {
    orderStatusLink(code: $code, emailAddress: $emailAddress) { code token expiresAt }
  }
`

export const orderKeys = {
  all: ['orders'] as const,
  list: () => [...orderKeys.all, 'list'] as const,
  detail: (code: string) => [...orderKeys.all, 'detail', code] as const,
}

export function useOrders() {
  const { shop } = useStore()
  return useQuery({
    queryKey: orderKeys.list(),
    queryFn: async () =>
      (await shop<{ activeCustomer: { orders: { items: OrderSummary[] } } | null }>(MY_ORDERS)).activeCustomer?.orders.items ?? [],
  })
}

export function useOrder(code: string, options: { enabled?: boolean; token?: string | null } = {}) {
  const { shop } = useStore()
  const token = options.token ?? undefined
  return useQuery({
    queryKey: [...orderKeys.detail(code), token ?? null],
    queryFn: async () =>
      token
        ? (await shop<{ orderStatus: Order | null }>(ORDER_STATUS, { code, token })).orderStatus
        : (await shop<{ orderByCode: Order | null }>(ORDER_BY_CODE, { code })).orderByCode,
    enabled: options.enabled ?? true,
    retry: false,
    refetchInterval: query => (query.state.data?.state === 'PaymentAuthorized' ? 5000 : false),
  })
}

export function useFindOrder() {
  const { shop } = useStore()
  return useMutation({
    mutationFn: async (input: { code: string; emailAddress: string }) =>
      (await shop<{ orderStatusLink: OrderStatusLink | null }>(ORDER_STATUS_LINK, input)).orderStatusLink,
  })
}

const STATE_LABELS: Record<string, string> = {
  AddingItems: 'Not placed yet',
  ArrangingPayment: 'Awaiting payment',
  PaymentAuthorized: 'Payment processing',
  PaymentSettled: 'Paid',
  PartiallyShipped: 'Partially shipped',
  Shipped: 'Shipped',
  PartiallyDelivered: 'Partially delivered',
  Delivered: 'Delivered',
  Cancelled: 'Cancelled',
}

export function orderStateLabel(state: string) {
  return STATE_LABELS[state] ?? state.replace(/([a-z])([A-Z])/g, '$1 $2')
}

export function orderStatusLabel(order: Pick<Order, 'state' | 'payments'>) {
  const unpaid = order.state === 'AddingItems' || order.state === 'ArrangingPayment'
  const last = order.payments?.[order.payments.length - 1]
  return unpaid && last?.state === 'Declined' ? 'Payment declined' : orderStateLabel(order.state)
}
