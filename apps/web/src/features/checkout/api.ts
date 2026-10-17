import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cartKeys, Order, ORDER_RESULT } from '@/features/cart/api'
import { orderKeys } from '@/features/orders/api'
import { ShopApiError, unwrap } from '@/lib/shop-api'
import { useStore } from '@/lib/store'

export type ShippingMethod = { id: string; name: string; price: number }
export type Country = { code: string; name: string }
export type Province = { code: string; name: string }

export type AddressInput = {
  fullName: string
  streetLine1: string
  streetLine2?: string
  city: string
  province?: string
  postalCode: string
  countryCode: string
  phoneNumber?: string
}

export type StripePaymentIntent = {
  paymentIntentId: string
  clientSecret: string
  stripeAccountId: string
  publishableKey: string
  paymentMethodCode: string
}

export type PreparedPayment = {
  order: Order
  card: StripePaymentIntent | null
  fallback: { code: string; name: string } | null
}

const CHECKOUT_OPTIONS = `
  query CheckoutOptions {
    eligibleShippingMethods { id name price }
    availableCountries { code name }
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

const SET_CUSTOMER = `
  mutation SetCustomer($input: CreateCustomerInput!) {
    setCustomerForOrder(input: $input) { ${ORDER_RESULT} }
  }
`

export type GuestDetails = { emailAddress: string; firstName: string; lastName: string; phoneNumber?: string }

export function splitName(fullName: string) {
  const [firstName = '', ...rest] = fullName.trim().split(/\s+/)
  return { firstName, lastName: rest.join(' ') }
}

const TRANSITION = `
  mutation Transition($state: String!) {
    transitionOrderToState(state: $state) { ${ORDER_RESULT} }
  }
`

const PREPARE_PAYMENT = `
  mutation PreparePayment {
    createStripePaymentIntent { paymentIntentId clientSecret stripeAccountId publishableKey paymentMethodCode }
  }
`

const PAYMENT_METHODS = `query PaymentMethods { eligiblePaymentMethods { code name isEligible } }`

const ADD_PAYMENT = `
  mutation AddPayment($input: PaymentInput!) {
    addPaymentToOrder(input: $input) { ${ORDER_RESULT} }
  }
`

const ALREADY_PAID = new Set(['NO_ACTIVE_ORDER_ERROR', 'ORDER_PAYMENT_STATE_ERROR'])

export function useCheckoutOptions() {
  const { shop } = useStore()
  return useQuery({
    queryKey: [...cartKeys.all, 'checkout-options'],
    queryFn: () => shop<{ eligibleShippingMethods: ShippingMethod[]; availableCountries: Country[] }>(CHECKOUT_OPTIONS),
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

export function useSetShippingMethod() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (shippingMethodId: string) =>
      unwrap((await shop<{ setOrderShippingMethod: Order }>(SET_SHIPPING, { ids: [shippingMethodId] })).setOrderShippingMethod),
    onSuccess: order => queryClient.setQueryData(cartKeys.active(), order),
  })
}

export function useBackToDetails() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => unwrap((await shop<{ transitionOrderToState: Order }>(TRANSITION, { state: 'AddingItems' })).transitionOrderToState),
    onSuccess: order => queryClient.setQueryData(cartKeys.active(), order),
  })
}

export function useContinueToPayment() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { address: AddressInput; shippingMethodId: string; guest?: GuestDetails }): Promise<PreparedPayment> => {
      unwrap((await shop<{ setOrderShippingAddress: Order }>(SET_ADDRESS, { input: input.address })).setOrderShippingAddress)
      unwrap((await shop<{ setOrderShippingMethod: Order }>(SET_SHIPPING, { ids: [input.shippingMethodId] })).setOrderShippingMethod)
      if (input.guest) {
        unwrap((await shop<{ setCustomerForOrder: Order }>(SET_CUSTOMER, { input: input.guest })).setCustomerForOrder)
      }
      const order = unwrap(
        (await shop<{ transitionOrderToState: Order }>(TRANSITION, { state: 'ArrangingPayment' })).transitionOrderToState,
      )
      const card = (await shop<{ createStripePaymentIntent: StripePaymentIntent | null }>(PREPARE_PAYMENT)).createStripePaymentIntent
      const methods = card ? [] : (await shop<{ eligiblePaymentMethods: Array<{ code: string; name: string; isEligible: boolean }> }>(PAYMENT_METHODS)).eligiblePaymentMethods
      const fallback = methods.find(method => method.isEligible) ?? null
      return { order, card, fallback: fallback && { code: fallback.code, name: fallback.name } }
    },
    onSuccess: prepared => queryClient.setQueryData(cartKeys.active(), prepared.order),
  })
}

export function useRecordPayment() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { method: string; paymentIntentId?: string }) => {
      const metadata = input.paymentIntentId ? { paymentIntentId: input.paymentIntentId } : {}
      try {
        return unwrap((await shop<{ addPaymentToOrder: Order }>(ADD_PAYMENT, { input: { method: input.method, metadata } })).addPaymentToOrder)
      } catch (error) {
        if (input.paymentIntentId && error instanceof ShopApiError && ALREADY_PAID.has(error.code ?? '')) {
          return null
        }
        throw error
      }
    },
    onSuccess: () => {
      queryClient.setQueryData(cartKeys.active(), null)
      queryClient.invalidateQueries({ queryKey: orderKeys.all })
    },
  })
}
