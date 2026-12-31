import { Elements, ExpressCheckoutElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { loadStripe, StripeExpressCheckoutElementConfirmEvent } from '@stripe/stripe-js'
import { ReactNode, useMemo, useRef, useState } from 'react'
import { useHref, useNavigate } from 'react-router-dom'
import { paths } from '@/config/paths'
import { Order } from '@/features/cart/api'
import {
  AddressInput,
  CheckoutConfig,
  CheckoutExtras,
  GuestDetails,
  ShippingMethod,
  splitName,
  useCheckoutOptions,
  useFetchShippingMethods,
  PlacedOrder,
  useCompleteCardPayment,
  usePlaceOrder,
  useRecordPayment,
  useReopenOrder,
  useSaveAddress,
  useSetShippingMethod,
} from '@/features/checkout/api'
import type { HumanCheckRequest } from '@/features/checkout/human-check'
import { stripeAppearance } from '@/features/checkout/stripe-appearance'
import { walletCountries } from '@/features/checkout/wallet-countries'
import { User } from '@/lib/auth'

export type StripeAddress = { line1: string; line2?: string | null; city: string; state: string; postal_code: string; country: string }
export type Billing = { name: string; email: string; phone?: string | null; address: StripeAddress }

export function addressFromStripe(value: { name: string; phone?: string | null; address: StripeAddress }, company?: string): AddressInput {
  return {
    fullName: value.name,
    company: company?.trim() || undefined,
    streetLine1: value.address.line1,
    streetLine2: value.address.line2 ?? '',
    city: value.address.city,
    province: value.address.state,
    postalCode: value.address.postal_code,
    countryCode: value.address.country,
    phoneNumber: value.phone ?? '',
  }
}

export function guestOf(user: User | null, emailAddress: string, address: AddressInput): GuestDetails | undefined {
  return user ? undefined : { emailAddress, ...splitName(address.fullName), phoneNumber: address.phoneNumber || undefined }
}

function cheapest(methods: ShippingMethod[]) {
  return [...methods].sort((a, b) => a.price - b.price)[0]
}

export function CheckoutElements({ order, config, children }: { order: Order; config: CheckoutConfig; children: ReactNode }) {
  const { publishableKey, stripeAccountId, paymentMethodTypes } = config.payment
  const stripe = useMemo(
    () => (publishableKey ? loadStripe(publishableKey, stripeAccountId ? { stripeAccount: stripeAccountId } : undefined) : null),
    [publishableKey, stripeAccountId],
  )
  const [appearance] = useState(stripeAppearance)
  if (!stripe) return null
  return (
    <Elements
      stripe={stripe}
      options={{
        mode: 'payment',
        // Cards are authorised here and charged only when the store records the payment for the order.
        captureMethod: 'manual',
        amount: Math.max(order.totalWithTax, 1),
        currency: order.currencyCode.toLowerCase(),
        allowedPaymentMethodTypes: paymentMethodTypes,
        appearance,
      }}
    >
      {children}
    </Elements>
  )
}

/**
 * Pays for an order that's been sent to payment: confirms the card with Stripe (an authorisation; nothing is taken yet),
 * then has the store record it, which charges the card and places the order. If anything fails the order is opened
 * again, so the shopper can change it and try again; the store releases a hold it couldn't use.
 */
export function useFinishPayment(config: CheckoutConfig) {
  const stripe = useStripe()
  const elements = useElements()
  const record = useRecordPayment()
  const complete = useCompleteCardPayment()
  const reopen = useReopenOrder()
  const navigate = useNavigate()
  const base = useHref('/').replace(/\/$/, '')
  const { payment } = config
  const placedPage = (code: string) => navigate(paths.app.order.getHref(code, { placed: true }), { replace: true })
  const failed = async (message: string): Promise<never> => {
    await reopen.mutateAsync().catch(() => undefined)
    throw new Error(message)
  }
  return async ({ order, intent, paidOrderCode, humanCheck }: PlacedOrder, billing: Billing | null) => {
    if (paidOrderCode) return placedPage(paidOrderCode)
    if (humanCheck) throw new Error('Confirm you’re a person, then pay again.')
    if (payment.canTakeCards) {
      if (!stripe || !elements) throw new Error('The payment form is still loading. Please try again.')
      if (!intent) throw new Error('Card payments aren’t available for this store right now. Please try again shortly.')
      // The form shows the amount it was opened with; the card is authorised for the order's total as it is now.
      elements.update({ amount: Math.max(order.totalWithTax, 1) })
      const returnUrl = new URL(base + paths.app.order.getHref(order.code), window.location.origin)
      const result = await stripe.confirmPayment({
        elements,
        clientSecret: intent.clientSecret,
        confirmParams: {
          return_url: returnUrl.toString(),
          ...(billing
            ? {
                payment_method_data: {
                  billing_details: {
                    name: billing.name,
                    email: billing.email,
                    phone: billing.phone || undefined,
                    address: { ...billing.address, line2: billing.address.line2 ?? '' },
                  },
                },
              }
            : {}),
        },
        redirect: 'if_required',
      })
      if (result.error) return failed(result.error.message ?? 'The payment didn’t go through. Check your details or try another card.')
      const outcome = await complete.mutateAsync(result.paymentIntent.id).catch(() => null)
      if (!outcome) {
        throw new Error('Your card was accepted, but we couldn’t reach the store to finish your order. Don’t pay again: we’ll finish it, and email you.')
      }
      if (!outcome.placed) return failed(outcome.message ?? 'The order couldn’t be placed, so your card wasn’t charged.')
      return placedPage(outcome.orderCode)
    }
    if (!payment.testMethod) throw new Error('This store can’t take payments yet.')
    await record.mutateAsync(payment.testMethod.code)
    return placedPage(order.code)
  }
}

type ExpressProps = {
  order: Order
  config: CheckoutConfig
  user: User | null
  extras?: (emailAddress: string) => CheckoutExtras
  onProblem: (message: string) => void
  divider?: boolean
  /** Hidden while the card form is paying, so the order isn't paid for twice at once. */
  paused?: boolean
  /** The human check's token, when the store asked for one (shared with the card form). */
  humanCheckToken?: () => string | null
  /** The store asked for a human check before another payment. */
  onHumanCheck?: (request: HumanCheckRequest) => void
}

export function ExpressCheckout({ order, config, user, extras, onProblem, divider, paused, humanCheckToken, onHumanCheck }: ExpressProps) {
  const elements = useElements()
  const options = useCheckoutOptions()
  const saveAddress = useSaveAddress()
  const setShipping = useSetShippingMethod()
  const fetchMethods = useFetchShippingMethods()
  const place = usePlaceOrder()
  const finish = useFinishPayment(config)
  const [wallets, setWallets] = useState<'pending' | 'shown' | 'none'>('pending')
  const orderRef = useRef(order)
  orderRef.current = order
  const { settings, payment } = config
  const methods = options.data?.eligibleShippingMethods ?? []
  const selected = order.shippingLines[0]?.shippingMethod.id
  const storeCountries = (options.data?.availableCountries ?? []).map(country => country.code)
  const countries = walletCountries(storeCountries)

  // A store that only delivers where wallets can't ship shows no wallets, rather than letting them ship anywhere.
  if (paused || !settings.wallets || !payment.canTakeCards || wallets === 'none' || (storeCountries.length && !countries.length)) return null

  const rates = (list: ShippingMethod[], selectedId?: string) =>
    [...list]
      .sort((a, b) => (a.id === selectedId ? -1 : b.id === selectedId ? 1 : a.price - b.price))
      .map(method => ({ id: method.id, displayName: method.name, amount: method.price }))

  const onConfirm = async (event: StripeExpressCheckoutElementConfirmEvent) => {
    if (!elements) return
    const submitted = await elements.submit()
    if (submitted.error) {
      event.paymentFailed({ reason: 'fail' })
      return
    }
    const shippingAddress = event.shippingAddress
    const emailAddress = user ? user.emailAddress : (event.billingDetails?.email ?? '').toLowerCase()
    try {
      if (!shippingAddress) throw new Error('The wallet didn’t share a delivery address.')
      const address = addressFromStripe({ name: shippingAddress.name, phone: event.billingDetails?.phone, address: shippingAddress.address as StripeAddress })
      const placed = await place.mutateAsync({
        order: orderRef.current,
        address,
        shippingMethodId: event.shippingRate?.id ?? (orderRef.current.shippingLines[0]?.shippingMethod.id as string),
        guest: guestOf(user, emailAddress, address),
        extras: { ...(user ? {} : { checkoutEmail: emailAddress }), ...(extras?.(emailAddress) ?? {}) },
        card: true,
        // The total the wallet sheet showed (it follows the order as the address and rate change).
        expectedTotal: orderRef.current.totalWithTax,
        humanCheckToken: humanCheckToken?.() ?? null,
      })
      if (placed.humanCheck) {
        event.paymentFailed({ reason: 'fail' })
        onHumanCheck?.(placed.humanCheck)
        return
      }
      await finish(placed, null)
    } catch (error) {
      event.paymentFailed({ reason: 'fail' })
      onProblem((error as Error).message)
    }
  }

  return (
    <div className="space-y-4">
      <ExpressCheckoutElement
        options={{
          buttonHeight: 48,
          emailRequired: true,
          phoneNumberRequired: settings.phone === 'REQUIRED',
          shippingAddressRequired: true,
          allowedShippingCountries: countries.length ? countries : undefined,
          layout: { maxColumns: 3, maxRows: 1, overflow: 'auto' },
        }}
        onReady={event => setWallets(Object.values(event.availablePaymentMethods ?? {}).some(Boolean) ? 'shown' : 'none')}
        onClick={event => event.resolve({ shippingRates: rates(methods, selected) })}
        onShippingAddressChange={async event => {
          try {
            await saveAddress.mutateAsync({
              fullName: event.name ?? '',
              streetLine1: '',
              city: event.address.city ?? '',
              province: event.address.state ?? '',
              postalCode: event.address.postal_code ?? '',
              countryCode: event.address.country,
            })
            const available = await fetchMethods()
            if (!available.length) {
              event.reject()
              return
            }
            const updated = await setShipping.mutateAsync(cheapest(available).id)
            elements?.update({ amount: Math.max(updated.totalWithTax, 1) })
            event.resolve({ shippingRates: rates(available, cheapest(available).id) })
          } catch {
            event.reject()
          }
        }}
        onShippingRateChange={async event => {
          try {
            const updated = await setShipping.mutateAsync(event.shippingRate.id)
            elements?.update({ amount: Math.max(updated.totalWithTax, 1) })
            event.resolve()
          } catch {
            event.reject()
          }
        }}
        onConfirm={onConfirm}
      />
      {divider && wallets === 'shown' && (
        <div className="text-muted-foreground flex items-center gap-3 text-xs uppercase">
          <span className="bg-border h-px flex-1" />
          or pay below
          <span className="bg-border h-px flex-1" />
        </div>
      )}
    </div>
  )
}
