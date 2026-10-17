import {
  AddressElement,
  Elements,
  ExpressCheckoutElement,
  LinkAuthenticationElement,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js'
import { loadStripe, StripeAddressElementChangeEvent, StripeExpressCheckoutElementConfirmEvent } from '@stripe/stripe-js'
import { Lock } from 'lucide-react'
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { paths } from '@/config/paths'
import { Order } from '@/features/cart/api'
import {
  AddressInput,
  CheckoutConfig,
  CheckoutExtras,
  Country,
  GuestDetails,
  ShippingMethod,
  splitName,
  useCheckoutOptions,
  useFetchShippingMethods,
  usePlaceOrder,
  useProvinces,
  useRecordPayment,
  useReopenOrder,
  useSaveAddress,
  useSaveCheckoutFields,
  useSavedAddresses,
  useSetShippingMethod,
} from '@/features/checkout/api'
import { suggestEmail } from '@/features/checkout/email-suggestion'
import { stripeAppearance } from '@/features/checkout/stripe-appearance'
import { User, useSignIn } from '@/lib/auth'
import { formatMoney } from '@/lib/shop-api'
import { cn } from '@/lib/utils'
import { MobileSummary, OrderSummary, Totals } from './order-summary'

type Problem = { target: string; message: string }
type FormProps = { order: Order; config: CheckoutConfig; user: User | null }
type StripeAddress = { line1: string; line2?: string | null; city: string; state: string; postal_code: string; country: string }

const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function addressFromStripe(value: { name: string; phone?: string | null; address: StripeAddress }, company?: string): AddressInput {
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

function cheapest(methods: ShippingMethod[]) {
  return [...methods].sort((a, b) => a.price - b.price)[0]
}

function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

function useDelivery(order: Order) {
  const options = useCheckoutOptions()
  const saveAddress = useSaveAddress()
  const setShipping = useSetShippingMethod()
  const reopen = useReopenOrder()
  const methods = options.data?.eligibleShippingMethods ?? []
  const selected = order.shippingLines[0]?.shippingMethod.id
  const [ready, setReady] = useState(!!order.shippingAddress?.streetLine1)
  const saved = useRef(order.shippingAddress?.streetLine1 ? 'saved' : '')
  const timer = useRef<number>(undefined)
  const save = useLatest(saveAddress.mutate)
  const reopened = useRef(false)

  useEffect(() => {
    if (order.state === 'ArrangingPayment' && !reopened.current) {
      reopened.current = true
      reopen.mutate()
    }
  }, [order.state, reopen])

  useEffect(() => {
    if (!ready || order.state !== 'AddingItems' || options.isFetching || !methods.length || setShipping.isPending) return
    if (selected && methods.some(method => method.id === selected)) return
    setShipping.mutate(cheapest(methods).id)
  }, [ready, order.state, options.isFetching, methods, selected, setShipping])

  const onAddress = useCallback(
    (address: AddressInput | null) => {
      window.clearTimeout(timer.current)
      if (!address) {
        setReady(false)
        return
      }
      timer.current = window.setTimeout(() => {
        const key = JSON.stringify(address)
        if (key === saved.current) {
          setReady(true)
          return
        }
        save.current(address, {
          onSuccess: () => {
            saved.current = key
            setReady(true)
          },
        })
      }, 450)
    },
    [save],
  )

  return {
    methods,
    countries: options.data?.availableCountries ?? [],
    selected,
    ready,
    loading: options.isFetching || saveAddress.isPending,
    onAddress,
    choose: (id: string) => setShipping.mutate(id),
  }
}

function useExtras(order: Order) {
  const saveFields = useSaveCheckoutFields()
  const [note, setNote] = useState(order.customFields?.shopperNote ?? '')
  const [optIn, setOptIn] = useState(!!order.customFields?.marketingOptIn)
  const save = (fields: CheckoutExtras) => saveFields.mutate(fields)
  return { note, setNote, optIn, setOptIn, save }
}

function Section({ id, title, action, description, children }: { id: string; title: string; action?: ReactNode; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 space-y-4">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {description && <p className="text-muted-foreground -mt-2 text-sm">{description}</p>}
      {children}
    </section>
  )
}

function ShippingMethods({ delivery, currencyCode }: { delivery: ReturnType<typeof useDelivery>; currencyCode: string }) {
  if (!delivery.ready) {
    return <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">Enter your delivery address to see shipping options.</p>
  }
  if (!delivery.methods.length && !delivery.loading) {
    return <p className="text-destructive rounded-lg border p-4 text-sm">This store doesn’t ship to that address yet. Check the country and postal code.</p>
  }
  return (
    <RadioGroup value={delivery.selected ?? ''} onValueChange={value => value && delivery.choose(value)} aria-label="Shipping method" className="gap-0 overflow-hidden rounded-lg border">
      {delivery.methods.map(method => (
        <Label
          key={method.id}
          className="has-[[data-checked]]:bg-muted/50 flex min-h-14 cursor-pointer items-center gap-3 border-b px-4 py-3 font-normal last:border-b-0"
        >
          <RadioGroupItem value={method.id} />
          <span className="flex-1">
            <span className="block text-sm font-medium">{method.name}</span>
            {method.description && <span className="text-muted-foreground block text-xs">{method.description.replace(/<[^>]+>/g, '')}</span>}
          </span>
          <span className="text-sm tabular-nums">{method.price ? formatMoney(method.price, currencyCode) : 'Free'}</span>
        </Label>
      ))}
    </RadioGroup>
  )
}

function Extras({ config, extras }: { config: CheckoutConfig; extras: ReturnType<typeof useExtras> }) {
  const [noteOpen, setNoteOpen] = useState(!!extras.note)
  const { settings } = config
  if (!settings.orderNotes && !settings.marketingOptIn) return null
  return (
    <div className="space-y-4">
      {settings.orderNotes &&
        (noteOpen ? (
          <div className="space-y-2">
            <Label htmlFor="shopper-note">Note for the store (optional)</Label>
            <Textarea
              id="shopper-note"
              value={extras.note}
              maxLength={500}
              rows={3}
              className="text-base sm:text-sm"
              onChange={event => extras.setNote(event.target.value)}
              onBlur={() => extras.save({ shopperNote: extras.note.trim() || null })}
            />
          </div>
        ) : (
          <button type="button" className="text-primary text-sm underline underline-offset-4" onClick={() => setNoteOpen(true)}>
            Add a note for the store
          </button>
        ))}
      {settings.marketingOptIn && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <Checkbox
            checked={extras.optIn}
            onCheckedChange={checked => {
              extras.setOptIn(!!checked)
              extras.save({ marketingOptIn: !!checked })
            }}
          />
          {settings.marketingOptInLabel}
        </label>
      )}
    </div>
  )
}

function ErrorSummary({ problems }: { problems: Problem[] }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (problems.length) {
      ref.current?.focus()
      ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [problems])
  if (!problems.length) return null
  return (
    <div ref={ref} tabIndex={-1} role="alert" className="border-destructive/40 bg-destructive/5 rounded-lg border p-4 text-sm outline-none">
      <p className="text-destructive font-medium">{problems.length === 1 ? 'Check this before paying:' : 'Check these before paying:'}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {problems.map(problem => (
          <li key={problem.message}>
            <a href={`#${problem.target}`} className="underline underline-offset-4">
              {problem.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PayButton({ order, paying, disabled, onPay }: { order: Order; paying: boolean; disabled?: boolean; onPay: () => void }) {
  return (
    <Button type="button" size="lg" className="h-12 w-full text-base" disabled={paying || disabled} onClick={onPay}>
      <Lock className="size-4" />
      {paying ? 'Processing…' : `Pay ${formatMoney(order.totalWithTax, order.currencyCode)}`}
    </Button>
  )
}

function CheckoutShell({ order, config, shippingReady, children }: { order: Order; config: CheckoutConfig; shippingReady: boolean; children: ReactNode }) {
  return (
    <div className="grid gap-x-12 lg:grid-cols-[minmax(0,1fr)_400px]">
      <MobileSummary order={order} settings={config.settings} shippingReady={shippingReady} />
      <div className="space-y-10 py-6 lg:py-0">{children}</div>
      <aside aria-label="Order summary" className="hidden lg:block">
        <div className="bg-muted/30 sticky top-8 rounded-xl border p-6">
          <h2 className="mb-5 text-lg font-semibold">Order summary</h2>
          <OrderSummary order={order} settings={config.settings} shippingReady={shippingReady} />
        </div>
      </aside>
    </div>
  )
}

function PaySection({ order, children }: { order: Order; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="lg:hidden">
        <Totals order={order} shippingReady={!!order.shippingLines.length} />
      </div>
      {children}
    </div>
  )
}

function ContactHeading({ user }: { user: User | null }) {
  const signIn = useSignIn()
  if (user) return null
  return (
    <button type="button" className="text-primary text-sm underline underline-offset-4" onClick={() => signIn()}>
      Sign in
    </button>
  )
}

function EmailSuggestion({ email, onAccept }: { email: string; onAccept: (email: string) => void }) {
  const suggestion = EMAIL_ADDRESS.test(email) ? suggestEmail(email) : null
  if (!suggestion) return null
  return (
    <p className="text-sm" aria-live="polite">
      Did you mean{' '}
      <button type="button" className="text-primary font-medium underline underline-offset-4" onClick={() => onAccept(suggestion)}>
        {suggestion}
      </button>
      ?
    </p>
  )
}

export function StripeCheckout(props: FormProps) {
  const { publishableKey, stripeAccountId, paymentMethodTypes } = props.config.payment
  const stripe = useMemo(
    () => loadStripe(publishableKey as string, stripeAccountId ? { stripeAccount: stripeAccountId } : undefined),
    [publishableKey, stripeAccountId],
  )
  const [appearance] = useState(stripeAppearance)
  return (
    <Elements
      stripe={stripe}
      options={{
        mode: 'payment',
        amount: Math.max(props.order.totalWithTax, 1),
        currency: props.order.currencyCode.toLowerCase(),
        allowedPaymentMethodTypes: paymentMethodTypes,
        appearance,
      }}
    >
      <StripeCheckoutForm {...props} />
    </Elements>
  )
}

function StripeCheckoutForm({ order, config, user }: FormProps) {
  const stripe = useStripe()
  const elements = useElements()
  const navigate = useNavigate()
  const delivery = useDelivery(order)
  const extras = useExtras(order)
  const place = usePlaceOrder()
  const record = useRecordPayment()
  const saveFields = useSaveCheckoutFields()
  const saveAddress = useSaveAddress()
  const setShipping = useSetShippingMethod()
  const fetchMethods = useFetchShippingMethods()
  const saved = useSavedAddresses(!!user)
  const { settings, payment } = config
  const guest = !user
  const orderRef = useLatest(order)
  const [email, setEmail] = useState(order.customFields?.checkoutEmail ?? '')
  const [emailKey, setEmailKey] = useState(0)
  const [emailComplete, setEmailComplete] = useState(EMAIL_ADDRESS.test(order.customFields?.checkoutEmail ?? ''))
  const [company, setCompany] = useState(order.shippingAddress?.company ?? '')
  const [billingSame, setBillingSame] = useState(true)
  const [wallets, setWallets] = useState<'pending' | 'shown' | 'none'>('pending')
  const [problems, setProblems] = useState<Problem[]>([])
  const [paying, setPaying] = useState(false)
  const countries = delivery.countries.map(country => country.code)

  const prefill = order.shippingAddress?.streetLine1
    ? order.shippingAddress
    : saved.data?.find(address => address.defaultShippingAddress) ?? saved.data?.[0]
  const defaultValues = prefill
    ? {
        name: prefill.fullName ?? '',
        phone: prefill.phoneNumber ?? '',
        address: {
          line1: prefill.streetLine1 ?? '',
          line2: prefill.streetLine2 ?? '',
          city: prefill.city ?? '',
          state: prefill.province ?? '',
          postal_code: prefill.postalCode ?? '',
          country: prefill.countryCode ?? config.country ?? 'US',
        },
      }
    : { name: user ? `${user.firstName} ${user.lastName}`.trim() : '', address: { country: config.country ?? countries[0] ?? 'US' } }
  const contacts = (saved.data ?? []).map(address => ({
    name: address.fullName,
    phone: address.phoneNumber ?? undefined,
    address: {
      line1: address.streetLine1,
      line2: address.streetLine2 ?? undefined,
      city: address.city,
      state: address.province ?? '',
      postal_code: address.postalCode,
      country: address.countryCode,
    },
  }))

  const onAddressChange = (event: StripeAddressElementChangeEvent) => {
    delivery.onAddress(event.complete ? addressFromStripe(event.value as never, company) : null)
  }

  const emailAddressOf = (typed: string) => (guest ? typed.trim().toLowerCase() : (user as User).emailAddress)
  const extrasOf = (emailAddress: string): CheckoutExtras => ({
    ...(guest ? { checkoutEmail: emailAddress } : {}),
    ...(settings.orderNotes ? { shopperNote: extras.note.trim() || null } : {}),
    ...(settings.marketingOptIn ? { marketingOptIn: extras.optIn } : {}),
  })
  const guestOf = (emailAddress: string, address: AddressInput): GuestDetails | undefined =>
    guest ? { emailAddress, ...splitName(address.fullName), phoneNumber: address.phoneNumber || undefined } : undefined

  const finish = async (code: string, intent: { clientSecret: string; paymentMethodCode: string } | null, billing: { name: string; email: string; phone?: string | null; address: StripeAddress } | null) => {
    if (!stripe || !elements) return
    if (payment.canTakeCards) {
      if (!intent) throw new Error('Card payments aren’t available for this store right now. Please try again shortly.')
      const returnUrl = new URL(paths.app.order.getHref(code), window.location.origin)
      returnUrl.searchParams.set('pay', intent.paymentMethodCode)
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
      if (result.error) throw new Error(result.error.message ?? 'The payment didn’t go through. Check your details or try another card.')
      await record.mutateAsync({ method: intent.paymentMethodCode, paymentIntentId: result.paymentIntent.id })
    } else if (payment.testMethod) {
      await record.mutateAsync({ method: payment.testMethod.code })
    } else {
      throw new Error('This store can’t take payments yet.')
    }
    navigate(paths.app.order.getHref(code, { placed: true }), { replace: true })
  }

  const pay = async () => {
    if (!stripe || !elements) return
    const found: Problem[] = []
    const emailAddress = emailAddressOf(email)
    if (guest && !emailComplete) found.push({ target: 'contact', message: 'Enter your email address' })
    if (settings.company === 'REQUIRED' && !company.trim()) found.push({ target: 'company', message: 'Enter your company name' })
    const submitted = await elements.submit()
    if (submitted.error) found.push({ target: payment.canTakeCards ? 'payment' : 'delivery', message: submitted.error.message ?? 'Check the highlighted fields' })
    const shipping = await elements.getElement('address', { mode: 'shipping' })?.getValue()
    if (!shipping?.complete) found.push({ target: 'delivery', message: 'Enter your full delivery address' })
    if (!delivery.selected) found.push({ target: 'shipping-method', message: 'Choose a shipping method' })
    if (found.length || !shipping) {
      setProblems(found)
      return
    }
    setProblems([])
    setPaying(true)
    try {
      const address = addressFromStripe(shipping.value as never, company)
      const billingValue = billingSame ? shipping.value : (await elements.getElement('address', { mode: 'billing' })?.getValue())?.value
      const placed = await place.mutateAsync({
        order: orderRef.current,
        address,
        shippingMethodId: delivery.selected as string,
        guest: guestOf(emailAddress, address),
        extras: extrasOf(emailAddress),
        card: payment.canTakeCards,
      })
      const billing = billingValue ? { name: billingValue.name, email: emailAddress, phone: billingValue.phone, address: billingValue.address as StripeAddress } : null
      await finish(placed.order.code, placed.intent, billing)
    } catch (error) {
      setProblems([{ target: 'payment', message: (error as Error).message }])
    } finally {
      setPaying(false)
    }
  }

  const rates = (methods: ShippingMethod[], selectedId?: string) =>
    [...methods]
      .sort((a, b) => (a.id === selectedId ? -1 : b.id === selectedId ? 1 : a.price - b.price))
      .map(method => ({ id: method.id, displayName: method.name, amount: method.price }))

  const onExpressConfirm = async (event: StripeExpressCheckoutElementConfirmEvent) => {
    if (!stripe || !elements) return
    const submitted = await elements.submit()
    if (submitted.error) {
      event.paymentFailed({ reason: 'fail' })
      return
    }
    const shippingAddress = event.shippingAddress
    const emailAddress = guest ? (event.billingDetails?.email ?? '').toLowerCase() : (user as User).emailAddress
    try {
      if (!shippingAddress) throw new Error('The wallet didn’t share a delivery address.')
      const address = addressFromStripe({ name: shippingAddress.name, phone: event.billingDetails?.phone, address: shippingAddress.address as StripeAddress })
      const placed = await place.mutateAsync({
        order: orderRef.current,
        address,
        shippingMethodId: event.shippingRate?.id ?? (delivery.selected as string),
        guest: guestOf(emailAddress, address),
        extras: extrasOf(emailAddress),
        card: true,
      })
      await finish(placed.order.code, placed.intent, null)
    } catch (error) {
      event.paymentFailed({ reason: 'fail' })
      setProblems([{ target: 'payment', message: (error as Error).message }])
    }
  }

  return (
    <CheckoutShell order={order} config={config} shippingReady={delivery.ready}>
      <ErrorSummary problems={problems} />
      {settings.wallets && payment.canTakeCards && wallets !== 'none' && (
        <section aria-label="Express checkout" className={cn('space-y-4', wallets === 'pending' && 'min-h-12')}>
          <ExpressCheckoutElement
            options={{
              buttonHeight: 48,
              emailRequired: true,
              phoneNumberRequired: settings.phone === 'REQUIRED',
              shippingAddressRequired: true,
              allowedShippingCountries: countries,
              layout: { maxColumns: 3, maxRows: 1, overflow: 'auto' },
            }}
            onReady={event => setWallets(Object.values(event.availablePaymentMethods ?? {}).some(Boolean) ? 'shown' : 'none')}
            onClick={event => event.resolve({ shippingRates: rates(delivery.methods, delivery.selected) })}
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
                const methods = await fetchMethods()
                if (!methods.length) {
                  event.reject()
                  return
                }
                const updated = await setShipping.mutateAsync(cheapest(methods).id)
                elements?.update({ amount: Math.max(updated.totalWithTax, 1) })
                event.resolve({ shippingRates: rates(methods, cheapest(methods).id) })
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
            onConfirm={onExpressConfirm}
          />
          {wallets === 'shown' && (
            <div className="text-muted-foreground flex items-center gap-3 text-xs uppercase">
              <span className="bg-border h-px flex-1" />
              or pay below
              <span className="bg-border h-px flex-1" />
            </div>
          )}
        </section>
      )}

      <Section id="contact" title="Contact" action={<ContactHeading user={user} />}>
        {user ? (
          <p className="text-muted-foreground text-sm">Signed in as {user.emailAddress}</p>
        ) : (
          <div className="space-y-2">
            <LinkAuthenticationElement
              key={emailKey}
              options={{ defaultValues: { email } }}
              onChange={event => {
                setEmail(event.value.email)
                setEmailComplete(event.complete)
              }}
              onBlur={() => {
                if (EMAIL_ADDRESS.test(email)) saveFields.mutate({ checkoutEmail: email.trim().toLowerCase() })
              }}
            />
            <EmailSuggestion
              email={email}
              onAccept={suggested => {
                setEmail(suggested)
                setEmailKey(current => current + 1)
                saveFields.mutate({ checkoutEmail: suggested })
              }}
            />
          </div>
        )}
      </Section>

      <Section id="delivery" title="Delivery">
        {(!user || !saved.isLoading) && (
          <AddressElement
            options={{
              mode: 'shipping',
              allowedCountries: countries.length ? countries : undefined,
              defaultValues,
              contacts: contacts.length ? contacts : undefined,
              fields: { phone: settings.phone === 'HIDDEN' ? 'never' : 'always' },
              validation: { phone: { required: settings.phone === 'REQUIRED' ? 'always' : 'never' } },
              display: { name: 'full' },
            }}
            onChange={onAddressChange}
          />
        )}
        {settings.phone !== 'HIDDEN' && <p className="text-muted-foreground text-xs">We only use your phone number for questions about delivery.</p>}
        {settings.company !== 'HIDDEN' && (
          <div id="company" className="space-y-2">
            <Label htmlFor="company-name">{settings.company === 'REQUIRED' ? 'Company' : 'Company (optional)'}</Label>
            <Input id="company-name" autoComplete="organization" value={company} onChange={event => setCompany(event.target.value)} className="h-11 text-base sm:text-sm" />
          </div>
        )}
      </Section>

      <Section id="shipping-method" title="Shipping method">
        <ShippingMethods delivery={delivery} currencyCode={order.currencyCode} />
      </Section>

      <Section id="payment" title="Payment" description="All transactions are secure and encrypted.">
        {payment.canTakeCards ? (
          <div className="space-y-4">
            <div className="rounded-lg border p-4">
              <PaymentElement
                options={{
                  layout: settings.paymentLayout === 'ACCORDION' ? { type: 'accordion', defaultCollapsed: false } : { type: 'tabs' },
                  fields: { billingDetails: { address: 'never', email: 'never' } },
                  wallets: { applePay: 'never', googlePay: 'never' },
                }}
              />
            </div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <Checkbox checked={billingSame} onCheckedChange={checked => setBillingSame(!!checked)} />
              Billing address is the same as delivery
            </label>
            {!billingSame && <AddressElement options={{ mode: 'billing', allowedCountries: countries.length ? countries : undefined, display: { name: 'full' } }} />}
          </div>
        ) : payment.testMethod ? (
          <p className="bg-muted/40 rounded-lg border p-4 text-sm">
            This is a test store: paying places the order with “{payment.testMethod.name}”, and no real payment is taken.
          </p>
        ) : (
          <p className="text-muted-foreground rounded-lg border p-4 text-sm">This store can’t take payments yet.</p>
        )}
      </Section>

      <Extras config={config} extras={extras} />

      <PaySection order={order}>
        <PayButton order={order} paying={paying} disabled={!stripe || (!payment.canTakeCards && !payment.testMethod)} onPay={pay} />
      </PaySection>
    </CheckoutShell>
  )
}

type PlainValues = {
  emailAddress: string
  fullName: string
  company: string
  streetLine1: string
  streetLine2: string
  city: string
  province: string
  postalCode: string
  countryCode: string
  phoneNumber: string
}

function plainErrors(values: PlainValues, config: CheckoutConfig, guest: boolean, provincesNeeded: boolean) {
  const errors: Partial<Record<keyof PlainValues, string>> = {}
  if (guest && !EMAIL_ADDRESS.test(values.emailAddress.trim())) errors.emailAddress = 'Enter an email address like name@example.com'
  if (!values.fullName.trim()) errors.fullName = 'Enter your full name'
  if (!values.streetLine1.trim()) errors.streetLine1 = 'Enter your street address'
  if (!values.city.trim()) errors.city = 'Enter your city'
  if (!values.postalCode.trim()) errors.postalCode = 'Enter your postal code'
  if (provincesNeeded && !values.province) errors.province = 'Choose your state or province'
  if (config.settings.phone === 'REQUIRED' && !values.phoneNumber.trim()) errors.phoneNumber = 'Enter your phone number'
  if (config.settings.company === 'REQUIRED' && !values.company.trim()) errors.company = 'Enter your company name'
  return errors
}

const PROBLEM_TARGETS: Record<keyof PlainValues, string> = {
  emailAddress: 'contact',
  fullName: 'delivery',
  company: 'delivery',
  streetLine1: 'delivery',
  streetLine2: 'delivery',
  city: 'delivery',
  province: 'delivery',
  postalCode: 'delivery',
  countryCode: 'delivery',
  phoneNumber: 'delivery',
}

export function PlainCheckout({ order, config, user }: FormProps) {
  const navigate = useNavigate()
  const delivery = useDelivery(order)
  const extras = useExtras(order)
  const place = usePlaceOrder()
  const record = useRecordPayment()
  const saveFields = useSaveCheckoutFields()
  const { settings, payment } = config
  const guest = !user
  const address = order.shippingAddress
  const [values, setValues] = useState<PlainValues>(() => ({
    emailAddress: order.customFields?.checkoutEmail ?? '',
    fullName: address?.fullName || (user ? `${user.firstName} ${user.lastName}`.trim() : ''),
    company: address?.company ?? '',
    streetLine1: address?.streetLine1 ?? '',
    streetLine2: address?.streetLine2 ?? '',
    city: address?.city ?? '',
    province: address?.province ?? '',
    postalCode: address?.postalCode ?? '',
    countryCode: address?.countryCode || config.country || 'US',
    phoneNumber: address?.phoneNumber ?? '',
  }))
  const [touched, setTouched] = useState<Partial<Record<keyof PlainValues, boolean>>>({})
  const [line2Open, setLine2Open] = useState(!!values.streetLine2)
  const [problems, setProblems] = useState<Problem[]>([])
  const [paying, setPaying] = useState(false)
  const provinces = useProvinces(values.countryCode)
  const errors = plainErrors(values, config, guest, !!provinces.data?.length)
  const addressValid = !['fullName', 'streetLine1', 'city', 'postalCode', 'province', 'phoneNumber', 'company'].some(field => errors[field as keyof PlainValues])
  const addressOf = (current: PlainValues): AddressInput => ({
    fullName: current.fullName.trim(),
    company: current.company.trim() || undefined,
    streetLine1: current.streetLine1.trim(),
    streetLine2: current.streetLine2.trim(),
    city: current.city.trim(),
    province: current.province,
    postalCode: current.postalCode.trim(),
    countryCode: current.countryCode,
    phoneNumber: current.phoneNumber.trim(),
  })

  useEffect(() => {
    delivery.onAddress(addressValid ? addressOf(values) : null)
  }, [addressValid, values.fullName, values.company, values.streetLine1, values.streetLine2, values.city, values.province, values.postalCode, values.countryCode, values.phoneNumber])

  const set = (field: keyof PlainValues, value: string) => setValues(current => ({ ...current, [field]: value }))
  const blur = (field: keyof PlainValues) => () => {
    setTouched(current => ({ ...current, [field]: true }))
    if (field === 'emailAddress' && !errors.emailAddress) saveFields.mutate({ checkoutEmail: values.emailAddress.trim().toLowerCase() })
  }
  const shown = (field: keyof PlainValues) => (touched[field] ? errors[field] : undefined)

  const field = (name: keyof PlainValues, label: string, props: Partial<React.ComponentProps<typeof Input>> = {}, wide = false) => (
    <div className={cn('space-y-2', wide && 'sm:col-span-2')}>
      <Label htmlFor={`checkout-${name}`}>{label}</Label>
      <Input
        id={`checkout-${name}`}
        value={values[name]}
        onChange={event => set(name, event.target.value)}
        onBlur={blur(name)}
        aria-invalid={!!shown(name)}
        aria-describedby={shown(name) ? `checkout-${name}-error` : undefined}
        className="h-11 text-base sm:text-sm"
        {...props}
      />
      {shown(name) && (
        <p id={`checkout-${name}-error`} className="text-destructive text-sm">
          {shown(name)}
        </p>
      )}
    </div>
  )

  const pay = async () => {
    const found = (Object.keys(errors) as Array<keyof PlainValues>).map(name => ({ target: PROBLEM_TARGETS[name], message: errors[name] as string }))
    if (!delivery.selected) found.push({ target: 'shipping-method', message: 'Choose a shipping method' })
    setTouched(Object.fromEntries(Object.keys(values).map(name => [name, true])))
    if (found.length) {
      setProblems(found)
      document.getElementById(`checkout-${Object.keys(errors)[0]}`)?.focus()
      return
    }
    setProblems([])
    setPaying(true)
    try {
      const emailAddress = guest ? values.emailAddress.trim().toLowerCase() : (user as User).emailAddress
      const delivered = addressOf(values)
      const placed = await place.mutateAsync({
        order,
        address: delivered,
        shippingMethodId: delivery.selected as string,
        guest: guest ? { emailAddress, ...splitName(delivered.fullName), phoneNumber: delivered.phoneNumber || undefined } : undefined,
        extras: {
          ...(guest ? { checkoutEmail: emailAddress } : {}),
          ...(settings.orderNotes ? { shopperNote: extras.note.trim() || null } : {}),
          ...(settings.marketingOptIn ? { marketingOptIn: extras.optIn } : {}),
        },
        card: false,
      })
      if (!payment.testMethod) throw new Error('This store can’t take payments yet.')
      await record.mutateAsync({ method: payment.testMethod.code })
      navigate(paths.app.order.getHref(placed.order.code, { placed: true }), { replace: true })
    } catch (error) {
      setProblems([{ target: 'payment', message: (error as Error).message }])
    } finally {
      setPaying(false)
    }
  }

  return (
    <CheckoutShell order={order} config={config} shippingReady={delivery.ready}>
      <ErrorSummary problems={problems} />
      <Section id="contact" title="Contact" action={<ContactHeading user={user} />}>
        {user ? (
          <p className="text-muted-foreground text-sm">Signed in as {user.emailAddress}</p>
        ) : (
          <div className="space-y-2">
            {field('emailAddress', 'Email', { type: 'email', inputMode: 'email', autoComplete: 'email', autoCapitalize: 'off', spellCheck: false })}
            <EmailSuggestion email={values.emailAddress} onAccept={suggested => set('emailAddress', suggested)} />
          </div>
        )}
      </Section>

      <Section id="delivery" title="Delivery">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label>Country or region</Label>
            <Select
              value={values.countryCode}
              onValueChange={value => {
                if (!value) return
                setValues(current => ({ ...current, countryCode: value, province: '' }))
              }}
            >
              <SelectTrigger className="h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {delivery.countries.map((country: Country) => (
                  <SelectItem key={country.code} value={country.code}>
                    {country.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {field('fullName', 'Full name', { autoComplete: 'name' }, true)}
          {settings.company !== 'HIDDEN' && field('company', settings.company === 'REQUIRED' ? 'Company' : 'Company (optional)', { autoComplete: 'organization' }, true)}
          {field('streetLine1', 'Address', { autoComplete: 'address-line1' }, true)}
          {line2Open ? (
            field('streetLine2', 'Apartment, suite, etc. (optional)', { autoComplete: 'address-line2' }, true)
          ) : (
            <button type="button" className="text-primary justify-self-start text-sm underline underline-offset-4 sm:col-span-2" onClick={() => setLine2Open(true)}>
              Add apartment, suite, etc.
            </button>
          )}
          {field('city', 'City', { autoComplete: 'address-level2' })}
          {provinces.data?.length ? (
            <div className="space-y-2">
              <Label>{values.countryCode === 'CA' ? 'Province or territory' : 'State'}</Label>
              <Select value={values.province} onValueChange={value => value && set('province', value)}>
                <SelectTrigger className="h-11 w-full" aria-invalid={!!shown('province')}>
                  <SelectValue placeholder="Choose one" />
                </SelectTrigger>
                <SelectContent>
                  {provinces.data.map(province => (
                    <SelectItem key={province.code} value={province.code}>
                      {province.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {shown('province') && <p className="text-destructive text-sm">{shown('province')}</p>}
            </div>
          ) : (
            field('province', 'State or province (optional)', { autoComplete: 'address-level1' })
          )}
          {field('postalCode', 'Postal code', { autoComplete: 'postal-code', autoCapitalize: 'characters' })}
          {settings.phone !== 'HIDDEN' &&
            field('phoneNumber', settings.phone === 'REQUIRED' ? 'Phone' : 'Phone (optional)', { type: 'tel', autoComplete: 'tel', inputMode: 'tel' })}
        </div>
        {settings.phone !== 'HIDDEN' && <p className="text-muted-foreground text-xs">We only use your phone number for questions about delivery.</p>}
      </Section>

      <Section id="shipping-method" title="Shipping method">
        <ShippingMethods delivery={delivery} currencyCode={order.currencyCode} />
      </Section>

      <Section id="payment" title="Payment" description="All transactions are secure and encrypted.">
        {payment.testMethod ? (
          <p className="bg-muted/40 rounded-lg border p-4 text-sm">
            This is a test store: paying places the order with “{payment.testMethod.name}”, and no real payment is taken.
          </p>
        ) : (
          <p className="text-muted-foreground rounded-lg border p-4 text-sm">This store can’t take payments yet.</p>
        )}
      </Section>

      <Extras config={config} extras={extras} />

      <PaySection order={order}>
        <PayButton order={order} paying={paying} disabled={!payment.testMethod} onPay={pay} />
      </PaySection>
    </CheckoutShell>
  )
}
