import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { track } from '@/features/analytics/tracker'
import { unwrap } from '@/lib/shop-api'
import { useStore } from '@/lib/store'
import { useAuth } from '@/lib/auth'

export type OrderLine = {
  id: string
  quantity: number
  unitPrice: number
  linePrice: number
  featuredAsset: { preview: string } | null
  productVariant: {
    id: string
    name: string
    sku: string
    product: { slug: string; name: string }
    options: Array<{ name: string; groupId: string }>
  }
}

export function variantLabel(line: OrderLine) {
  return [...line.productVariant.options]
    .sort((a, b) => Number(a.groupId) - Number(b.groupId))
    .map(option => option.name)
    .join(' / ')
}

export type Address = {
  fullName: string | null
  company: string | null
  streetLine1: string | null
  streetLine2: string | null
  city: string | null
  province: string | null
  postalCode: string | null
  countryCode: string | null
  phoneNumber: string | null
}

export type Order = {
  __typename: 'Order'
  id: string
  code: string
  state: string
  orderPlacedAt: string | null
  totalQuantity: number
  subTotal: number
  shipping: number
  total: number
  totalWithTax: number
  currencyCode: string
  lines: OrderLine[]
  shippingAddress: Address | null
  shippingLines: Array<{ shippingMethod: { id: string; name: string } }>
  payments: Array<{ id: string; state: string }> | null
  customer: { emailAddress: string } | null
  couponCodes: string[]
  discounts: Array<{ description: string; amount: number }>
  customFields: { checkoutEmail: string | null; marketingOptIn: boolean | null; shopperNote: string | null } | null
}

export const ORDER_FIELDS = `
  __typename
  id
  code
  state
  orderPlacedAt
  totalQuantity
  subTotal
  shipping
  total
  totalWithTax
  currencyCode
  lines {
    id
    quantity
    unitPrice
    linePrice
    featuredAsset { preview }
    productVariant { id name sku product { slug name } options { name groupId } }
  }
  shippingAddress { fullName company streetLine1 streetLine2 city province postalCode countryCode phoneNumber }
  shippingLines { shippingMethod { id name } }
  payments { id state }
  customer { emailAddress }
  couponCodes
  discounts { description amount }
  customFields { checkoutEmail marketingOptIn shopperNote }
`

export const ORDER_RESULT = `__typename ... on Order { ${ORDER_FIELDS} } ... on ErrorResult { errorCode message }`

const ACTIVE_ORDER = `query ActiveOrder { activeOrder { ${ORDER_FIELDS} } }`

const ADD_ITEM = `
  mutation AddItem($productVariantId: ID!, $quantity: Int!) {
    addItemToOrder(productVariantId: $productVariantId, quantity: $quantity) { ${ORDER_RESULT} }
  }
`

const ADJUST_LINE = `
  mutation AdjustLine($orderLineId: ID!, $quantity: Int!) {
    adjustOrderLine(orderLineId: $orderLineId, quantity: $quantity) { ${ORDER_RESULT} }
  }
`

const REMOVE_LINE = `
  mutation RemoveLine($orderLineId: ID!) {
    removeOrderLine(orderLineId: $orderLineId) { ${ORDER_RESULT} }
  }
`

export const cartKeys = {
  all: ['cart'] as const,
  active: () => [...cartKeys.all, 'active'] as const,
}

export function useCart() {
  const { shop } = useStore()
  const { isLoading } = useAuth()
  return useQuery({
    queryKey: cartKeys.active(),
    queryFn: async () => (await shop<{ activeOrder: Order | null }>(ACTIVE_ORDER)).activeOrder,
    enabled: !isLoading,
    staleTime: 0,
  })
}

function useCartMutation<V extends Record<string, unknown>>(document: string, field: string, after?: () => void) {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (variables: V) => unwrap((await shop<Record<string, Order>>(document, variables))[field]),
    onSuccess: order => {
      queryClient.setQueryData(cartKeys.active(), order)
      after?.()
    },
  })
}

export type CartSettings = {
  mode: 'DRAWER' | 'PAGE' | 'BOTH'
  onAdd: 'OPEN_DRAWER' | 'NOTICE' | 'NOTHING'
  addOnLabel: string
  wallets: boolean
  discountCode: boolean
  orderNotes: boolean
  trustLine: string | null
  emptyCartLinks: Array<{ label: string; url: string }>
}

export type CartAddOn = {
  productId: string
  productVariantId: string | null
  name: string
  slug: string
  featuredAsset: { preview: string } | null
  price: number
  currencyCode: string
}

export type StorefrontCart = { settings: CartSettings; freeShippingThreshold: number | null; addOns: CartAddOn[] }

const STOREFRONT_CART = `
  query StorefrontCart {
    storefrontCart {
      settings { mode onAdd addOnLabel wallets discountCode orderNotes trustLine emptyCartLinks { label url } }
      freeShippingThreshold
      addOns { productId productVariantId name slug featuredAsset { preview } price currencyCode }
    }
  }
`

export function useStorefrontCart() {
  const { shop } = useStore()
  const cart = useCart()
  const contents = (cart.data?.lines ?? []).map(line => line.productVariant.id).join(',')
  return useQuery({
    queryKey: [...cartKeys.all, 'storefront', contents],
    queryFn: async () => (await shop<{ storefrontCart: StorefrontCart }>(STOREFRONT_CART)).storefrontCart,
    enabled: !cart.isLoading,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}

export function useAddToCart() {
  return useCartMutation<{ productVariantId: string; quantity: number }>(ADD_ITEM, 'addItemToOrder', () => track('add_to_cart'))
}

export function useAdjustCartLine() {
  return useCartMutation<{ orderLineId: string; quantity: number }>(ADJUST_LINE, 'adjustOrderLine')
}

export function useRemoveCartLine() {
  return useCartMutation<{ orderLineId: string }>(REMOVE_LINE, 'removeOrderLine')
}
