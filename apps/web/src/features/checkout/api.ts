import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cartKeys, Order, ORDER_RESULT } from '@/features/cart/api'
import { orderKeys } from '@/features/orders/api'
import { unwrap } from '@/lib/shop-api'
import { useStore } from '@/lib/store'

export type ShippingMethod = { id: string; name: string; price: number }
export type Country = { code: string; name: string }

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

const CHECKOUT_OPTIONS = `
  query CheckoutOptions {
    eligibleShippingMethods { id name price }
    eligiblePaymentMethods { code name isEligible }
    availableCountries { code name }
  }
`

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

const TO_PAYMENT = `
  mutation ToPayment {
    transitionOrderToState(state: "ArrangingPayment") {
      __typename
      ... on Order { id }
      ... on OrderStateTransitionError { errorCode message transitionError }
    }
  }
`

const ADD_PAYMENT = `
  mutation AddPayment($input: PaymentInput!) {
    addPaymentToOrder(input: $input) { ${ORDER_RESULT} }
  }
`

export function useCheckoutOptions() {
  const { shop } = useStore()
  return useQuery({
    queryKey: [...cartKeys.all, 'checkout-options'],
    queryFn: () =>
      shop<{
        eligibleShippingMethods: ShippingMethod[]
        eligiblePaymentMethods: Array<{ code: string; name: string; isEligible: boolean }>
        availableCountries: Country[]
      }>(CHECKOUT_OPTIONS),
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

export function usePlaceOrder() {
  const { shop } = useStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { address: AddressInput; shippingMethodId: string; paymentMethodCode: string }) => {
      unwrap((await shop<{ setOrderShippingAddress: Order }>(SET_ADDRESS, { input: input.address })).setOrderShippingAddress)
      unwrap((await shop<{ setOrderShippingMethod: Order }>(SET_SHIPPING, { ids: [input.shippingMethodId] })).setOrderShippingMethod)
      unwrap((await shop<{ transitionOrderToState: { __typename: string } }>(TO_PAYMENT)).transitionOrderToState)
      return unwrap(
        (await shop<{ addPaymentToOrder: Order }>(ADD_PAYMENT, { input: { method: input.paymentMethodCode, metadata: {} } }))
          .addPaymentToOrder,
      )
    },
    onSuccess: () => {
      queryClient.setQueryData(cartKeys.active(), null)
      queryClient.invalidateQueries({ queryKey: orderKeys.all })
    },
  })
}
