import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { track } from '@/features/analytics/tracker'
import { cartKeys, Order, ORDER_FIELDS, ORDER_RESULT } from '@/features/cart/api'
import type { HumanCheckRequest } from '@/features/checkout/human-check'
import { orderKeys } from '@/features/orders/api'
import { formatMoney, ShopApiError, unwrap } from '@/lib/shop-api'
import { useStore } from '@/lib/store'

export type ShippingMethod = { id: string; name: string; description: string; price: number }
export type Country = { code: string; name: string }
export type Province = { code: string; name: string }

export type AddressInput = {
  fullName: string
  company?: string
  streetLine1: string
  streetLine2?: string
  city: string
  province?: string
  postalCode: string
  countryCode: string
  phoneNumber?: string
}

/**
 * How checkout goes on: confirm this card payment, show the order a payment made earlier already placed, or (after
 * repeated declined cards) show the human check and pay again with its token.
 */
export type CardPaymentStart = { intent: StripePaymentIntent | null; paidOrderCode: string | null; humanCheck: HumanCheckRequest | null }

export type CardPaymentOutcome = { placed: boolean; orderCode: string; message: string | null }

/** An order sent to payment: the card payment to confirm, the code of the order an earlier payment placed, or a check to show first. */
export type PlacedOrder = { order: Order; intent: StripePaymentIntent | null; paidOrderCode: string | null; humanCheck: HumanCheckRequest | null }

export type StripePaymentIntent = {
  paymentIntentId: string
  clientSecret: string
  stripeAccountId: string
  publishableKey: string
  paymentMethodCode: string
}

export type CheckoutFieldMode = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED'

export type CheckoutSettings = {
  phone: CheckoutFieldMode
  company: CheckoutFieldMode
  marketingOptIn: boolean
  marketingOptInLabel: string
  wallets: boolean
  paymentLayout: 'TABS' | 'ACCORDION'
  discountCode: 'OPEN' | 'COLLAPSED' | 'HIDDEN'
  orderNotes: boolean
  refundPolicyUrl: string | null
  privacyPolicyUrl: string | null
  termsUrl: string | null
  shippingPolicyUrl: string | null
  supportEmail: string | null
  supportPhone: string | null
  thankYouMessage: string | null
}

export type CheckoutPayment = {
  publishableKey: string | null
  stripeAccountId: string | null
  canTakeCards: boolean
  cardMethodCode: string | null
  paymentMethodTypes: string[]
  testMethod: { code: string; name: string } | null
}

export type CheckoutConfig = { settings: CheckoutSettings; country: string | null; payment: CheckoutPayment }

export type SavedAddress = AddressInput & { defaultShippingAddress: boolean }

export type GuestDetails = { emailAddress: string; firstName: string; lastName: string; phoneNumber?: string }

export type CheckoutExtras = { marketingOptIn?: boolean | null; shopperNote?: string | null; checkoutEmail?: string | null }

export function splitName(fullName: string) {
  const [firstName = '', ...rest] = fullName.trim().split(/\s+/)
  return { firstName, lastName: rest.join(' ') }
}

const SETTINGS_FIELDS = `
  phone company marketingOptIn marketingOptInLabel wallets paymentLayout discountCode orderNotes
  refundPolicyUrl privacyPolicyUrl termsUrl shippingPolicyUrl supportEmail supportPhone thankYouMessage
`

const STOREFRONT_CHECKOUT = `
  query StorefrontCheckout {
    storefrontCheckout {
      settings { ${SETTINGS_FIELDS} }
      country
      payment { publishableKey stripeAccountId canTakeCards cardMethodCode paymentMethodTypes testMethod { code name } }
    }
  }
`

const CHECKOUT_OPTIONS = `
  query CheckoutOptions {
    eligibleShippingMethods { id name description price }
    availableCountries { code name }
  }
`

const SAVED_ADDRESSES = `
  query SavedAddresses {
    activeCustomer {
      addresses {
        fullName company streetLine1 streetLine2 city province postalCode phoneNumber defaultShippingAddress
        country { code }
      }
    }
  }
`

const PROVINCES = `query Provinces($countryCode: String!) { availableProvinces(countryCode: $countryCode) { code name } }`

const SET_ADDRESS = `
  mutation SetAddress($input: CreateAddressInput!) {
    setOrderShippingAddress(input: $input) { ${ORDER_RESULT} }
  }
`

const SET_SHIPPING = `
  mutation SetShipping($ids: [ID!]!) {
    setOrderShippingMethod(shippingMethodId: $ids) { ${ORDER_RESULT} }
  }
`

const SET_FIELDS = `
  mutation SetCheckoutFields($input: UpdateOrderInput!) {
    setOrderCustomFields(input: $input) { ${ORDER_RESULT} }
  }
`

const SET_CUSTOMER = `
  mutation SetCustomer($input: CreateCustomerInput!) {
    setCustomerForOrder(input: $input) { ${ORDER_RESULT} }
  }
`

const APPLY_COUPON = `
  mutation ApplyCoupon($code: String!) {
    applyCouponCode(couponCode: $code) { ${ORDER_RESULT} }
  }
`

const REMOVE_COUPON = `
  mutation RemoveCoupon($code: String!) {
    removeCouponCode(couponCode: $code) { ${ORDER_FIELDS} }
  }
`

const TRANSITION = `
  mutation Transition($state: String!) {
    transitionOrderToState(state: $state) { ${ORDER_RESULT} }
  }
`

const PREPARE_PAYMENT = `
  mutation PreparePayment($expectedTotal: Money!, $humanCheckToken: String) {
    createStripePaymentIntent(expectedTotal: $expectedTotal, humanCheckToken: $humanCheckToken) {
      intent { paymentIntentId clientSecret stripeAccountId publishableKey paymentMethodCode }
      paidOrderCode
      humanCheck { provider siteKey }
    }
  }
`

const COMPLETE_PAYMENT = `
  mutation CompleteCardPayment($paymentIntentId: String!) {
    completeCardPayment(paymentIntentId: $paymentIntentId) { placed orderCode message }
  }
`

const REOPEN = `
  mutation ReopenCheckout {
    reopenCheckout { ${ORDER_FIELDS} }
  }
`

const ADD_PAYMENT = `
  mutation AddPayment($input: PaymentInput!) {
    addPaymentToOrder(input: $input) { ${ORDER_RESULT} }
  }
`

/** An order the shopper can still change; any other state means it's placed. */
export const isOpenOrder = (order: Pick<Order, 'state'>) => order.state === 'AddingItems' || order.state === 'ArrangingPayment'

/** Only a failure to reach the store is retried; an answer, even a refusal, is final. */
const unreachable = (error: unknown) => error instanceof ShopApiError && (error.code === 'NETWORK' || /^HTTP_5/.test(error.code ?? ''))

const checkoutKeys = {
  config: ['checkout', 'config'] as const,
  addresses: ['checkout', 'addresses'] as const,
  options: [...cartKeys.all, 'checkout-options'] as const,
}

const CHECKOUT_PREVIEW = 'query CheckoutPreview { checkoutPreview }'
const REDEEM_CHECKOUT_LINK = 'mutation RedeemCheckoutLink($code: String!) { redeemCheckoutLink(code: $code) { page returnUrl preview } }'

export function useCheckoutPreview() {
  const { shop } = useStore()
  return useQuery({
    queryKey: ['checkout', 'preview'],
    queryFn: async () => (await shop<{ checkoutPreview: boolean }>(CHECKOUT_PREVIEW)).checkoutPreview,
    staleTime: 60_000,
  })
}

export function useRedeemCheckoutLink() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (code: string) => (await shop<{ redeemCheckoutLink: { page: 'CHECKOUT' | 'ORDERS'; returnUrl: string | null; preview: boolean } }>(REDEEM_CHECKOUT_LINK, { code }))
        .redeemCheckoutLink,
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

export function useStorefrontCheckout() {
  const { shop } = useStore()
  return useQuery({
    queryKey: checkoutKeys.config,
    queryFn: async () => (await shop<{ storefrontCheckout: CheckoutConfig }>(STOREFRONT_CHECKOUT)).storefrontCheckout,
    staleTime: 60_000,
  })
}

export function useCheckoutOptions() {
  const { shop } = useStore()
  return useQuery({
    queryKey: checkoutKeys.options,
    queryFn: () => shop<{ eligibleShippingMethods: ShippingMethod[]; availableCountries: Country[] }>(CHECKOUT_OPTIONS),
  })
}

export function useFetchShippingMethods() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return async () => {
    const options = await shop<{ eligibleShippingMethods: ShippingMethod[]; availableCountries: Country[] }>(CHECKOUT_OPTIONS)
    queryClient.setQueryData(checkoutKeys.options, options)
    return options.eligibleShippingMethods
  }
}

/**
 * Opens the order for changes again. The store records a card payment the shopper already authorised first, which
 * places the order (returned as it is, so check `isOpenOrder`), and cancels unfinished ones.
 */
export function useReopenOrder() {
  const { shop } = useStore()
  return useOrderMutation(async () => (await shop<{ reopenCheckout: Order }>(REOPEN)).reopenCheckout)
}

/**
 * Tells the store Stripe accepted the card: it records the payment, charges it and places the order. Safe to repeat,
 * so it's retried while the store can't be reached: the shopper's money is held, and the store must hear about it.
 */
export function useCompleteCardPayment() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (paymentIntentId: string) => (await shop<{ completeCardPayment: CardPaymentOutcome }>(COMPLETE_PAYMENT, { paymentIntentId })).completeCardPayment,
    retry: (failures, error) => failures < 6 && unreachable(error),
    retryDelay: attempt => Math.min(1000 * 2 ** attempt, 15_000),
    onSuccess: outcome => {
      if (outcome.placed) queryClient.setQueryData(cartKeys.active(), null)
      void queryClient.invalidateQueries({ queryKey: orderKeys.all })
    },
  })
}

export function useSavedAddresses(enabled: boolean) {
  const { shop } = useStore()
  return useQuery({
    queryKey: checkoutKeys.addresses,
    enabled,
    queryFn: async () => {
      const customer = (
        await shop<{ activeCustomer: { addresses: Array<Omit<SavedAddress, 'countryCode'> & { country: { code: string } }> } | null }>(SAVED_ADDRESSES)
      ).activeCustomer
      return (customer?.addresses ?? []).map(({ country, ...address }) => ({ ...address, countryCode: country.code }))
    },
  })
}

export function useProvinces(countryCode: string) {
  const { shop } = useStore()
  return useQuery({
    queryKey: ['provinces', countryCode],
    queryFn: async () => (await shop<{ availableProvinces: Province[] }>(PROVINCES, { countryCode })).availableProvinces,
    staleTime: Infinity,
    enabled: !!countryCode,
  })
}

function useOrderMutation<V>(run: (variables: V) => Promise<Order>, refreshOptions = false) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: order => {
      queryClient.setQueryData(cartKeys.active(), order)
      if (refreshOptions) void queryClient.invalidateQueries({ queryKey: checkoutKeys.options })
    },
  })
}

export function useSaveAddress() {
  const { shop } = useStore()
  return useOrderMutation(
    async (input: AddressInput) => unwrap((await shop<{ setOrderShippingAddress: Order }>(SET_ADDRESS, { input })).setOrderShippingAddress),
    true,
  )
}

export function useSetShippingMethod() {
  const { shop } = useStore()
  return useOrderMutation(async (shippingMethodId: string) =>
    unwrap((await shop<{ setOrderShippingMethod: Order }>(SET_SHIPPING, { ids: [shippingMethodId] })).setOrderShippingMethod),
  )
}

export function useSaveCheckoutFields() {
  const { shop } = useStore()
  return useOrderMutation(async (customFields: CheckoutExtras) =>
    unwrap((await shop<{ setOrderCustomFields: Order }>(SET_FIELDS, { input: { customFields } })).setOrderCustomFields),
  )
}

export function useApplyCoupon() {
  const { shop } = useStore()
  return useOrderMutation(async (code: string) => unwrap((await shop<{ applyCouponCode: Order }>(APPLY_COUPON, { code })).applyCouponCode))
}

export function useRemoveCoupon() {
  const { shop } = useStore()
  return useOrderMutation(async (code: string) => (await shop<{ removeCouponCode: Order }>(REMOVE_COUPON, { code })).removeCouponCode)
}

export type PlaceOrderInput = {
  order: Order
  address: AddressInput
  shippingMethodId: string
  guest?: GuestDetails
  extras?: CheckoutExtras
  card: boolean
  /** The total the shopper saw; the payment is only made for that amount. */
  expectedTotal: number
  /** The human check's token, when the store asked for one. */
  humanCheckToken?: string | null
}

export function usePlaceOrder() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ order, address, shippingMethodId, guest, extras, card, expectedTotal, humanCheckToken }: PlaceOrderInput): Promise<PlacedOrder> => {
      track('payment_submitted')
      const transition = async (state: string) =>
        unwrap((await shop<{ transitionOrderToState: Order }>(TRANSITION, { state })).transitionOrderToState)
      if (order.state === 'ArrangingPayment') {
        // The store decides: it records a payment already made (the order is then placed) or cancels unfinished ones.
        const opened = (await shop<{ reopenCheckout: Order }>(REOPEN)).reopenCheckout
        if (!isOpenOrder(opened)) return { order: opened, intent: null, paidOrderCode: opened.code, humanCheck: null }
      }
      unwrap((await shop<{ setOrderShippingAddress: Order }>(SET_ADDRESS, { input: address })).setOrderShippingAddress)
      unwrap((await shop<{ setOrderShippingMethod: Order }>(SET_SHIPPING, { ids: [shippingMethodId] })).setOrderShippingMethod)
      if (extras && Object.keys(extras).length) {
        unwrap((await shop<{ setOrderCustomFields: Order }>(SET_FIELDS, { input: { customFields: extras } })).setOrderCustomFields)
      }
      if (guest) {
        unwrap((await shop<{ setCustomerForOrder: Order }>(SET_CUSTOMER, { input: guest })).setCustomerForOrder)
      }
      const placed = await transition('ArrangingPayment')
      if (placed.totalWithTax !== expectedTotal) {
        queryClient.setQueryData(cartKeys.active(), placed)
        throw new Error(`Your total is now ${formatMoney(placed.totalWithTax, placed.currencyCode)}. Check your order, then pay again.`)
      }
      if (!card) return { order: placed, intent: null, paidOrderCode: null, humanCheck: null }
      const start = (await shop<{ createStripePaymentIntent: CardPaymentStart | null }>(PREPARE_PAYMENT, { expectedTotal, humanCheckToken })).createStripePaymentIntent
      return { order: placed, intent: start?.intent ?? null, paidOrderCode: start?.paidOrderCode ?? null, humanCheck: start?.humanCheck ?? null }
    },
    onSuccess: ({ order }) => queryClient.setQueryData(cartKeys.active(), order),
  })
}

/** Pays with the store's test method (local development only). Card payments go through useCompleteCardPayment. */
export function useRecordPayment() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (method: string) => unwrap((await shop<{ addPaymentToOrder: Order }>(ADD_PAYMENT, { input: { method, metadata: {} } })).addPaymentToOrder),
    onSuccess: () => {
      queryClient.setQueryData(cartKeys.active(), null)
      queryClient.invalidateQueries({ queryKey: orderKeys.all })
    },
  })
}
