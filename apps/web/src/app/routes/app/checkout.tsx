import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { Address, useCart } from '@/features/cart/api'
import {
  PreparedPayment,
  useBackToDetails,
  useCheckoutOptions,
  useContinueToPayment,
  useProvinces,
  useRecordPayment,
  useSetShippingMethod,
  splitName,
} from '@/features/checkout/api'
import { CardPayment } from '@/features/checkout/components/card-payment'
import { useAuth, useSignIn } from '@/lib/auth'
import { formatMoney } from '@/lib/shop-api'
import { useStore } from '@/lib/store'

const checkoutSchema = z.object({
  emailAddress: z.string().optional(),
  fullName: z.string().min(1, 'Name is required'),
  streetLine1: z.string().min(1, 'Address is required'),
  streetLine2: z.string().optional(),
  city: z.string().min(1, 'City is required'),
  province: z.string().optional(),
  postalCode: z.string().min(1, 'Postal code is required'),
  countryCode: z.string().min(2, 'Country is required'),
  phoneNumber: z.string().optional(),
  shippingMethodId: z.string().min(1, 'Choose a shipping method'),
})

type CheckoutForm = z.infer<typeof checkoutSchema>

const TEXT_FIELDS: Array<{ name: keyof CheckoutForm; label: string; autoComplete: string; span?: boolean }> = [
  { name: 'fullName', label: 'Full name', autoComplete: 'name', span: true },
  { name: 'streetLine1', label: 'Address', autoComplete: 'address-line1', span: true },
  { name: 'streetLine2', label: 'Apartment, suite (optional)', autoComplete: 'address-line2', span: true },
  { name: 'city', label: 'City', autoComplete: 'address-level2' },
  { name: 'postalCode', label: 'Postal code', autoComplete: 'postal-code' },
  { name: 'phoneNumber', label: 'Phone (optional)', autoComplete: 'tel' },
]

const PROVINCE_LABELS: Record<string, string> = { US: 'State', CA: 'Province or territory' }

function addressValues(address: Address) {
  return {
    fullName: address.fullName ?? '',
    streetLine1: address.streetLine1 ?? '',
    streetLine2: address.streetLine2 ?? '',
    city: address.city ?? '',
    province: address.province ?? '',
    postalCode: address.postalCode ?? '',
    countryCode: address.countryCode ?? 'US',
    phoneNumber: address.phoneNumber ?? '',
  }
}

export default function CheckoutPage() {
  const { user } = useAuth()
  const { store } = useStore()
  const navigate = useNavigate()
  const cart = useCart()
  const options = useCheckoutOptions()
  const setShipping = useSetShippingMethod()
  const continueToPayment = useContinueToPayment()
  const backToDetails = useBackToDetails()
  const recordPayment = useRecordPayment()
  const [prepared, setPrepared] = useState<PreparedPayment>()
  const loaded = useRef(false)

  const signIn = useSignIn()
  const form = useForm<CheckoutForm>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
      emailAddress: '',
      fullName: user ? `${user.firstName} ${user.lastName}`.trim() : '',
      streetLine1: '',
      streetLine2: '',
      city: '',
      province: '',
      postalCode: '',
      countryCode: store.currencyCode === 'CAD' ? 'CA' : 'US',
      phoneNumber: '',
      shippingMethodId: '',
    },
  })

  const countryCode = form.watch('countryCode')
  const provinces = useProvinces(countryCode)
  const shippingMethods = options.data?.eligibleShippingMethods ?? []
  const shippingMethodId = form.watch('shippingMethodId')

  useEffect(() => {
    const order = cart.data
    if (!order || loaded.current) return
    loaded.current = true
    if (order.shippingAddress?.streetLine1) {
      form.reset({ ...form.getValues(), ...addressValues(order.shippingAddress) })
    }
    if (order.state === 'ArrangingPayment') {
      backToDetails.mutate()
    }
  }, [cart.data, form, backToDetails])

  useEffect(() => {
    if (!form.getValues('shippingMethodId') && shippingMethods[0]) {
      form.setValue('shippingMethodId', shippingMethods[0].id)
    }
  }, [form, shippingMethods])

  useEffect(() => {
    const current = cart.data?.shippingLines[0]?.shippingMethod.id
    if (!prepared && shippingMethodId && current !== shippingMethodId && cart.data?.state === 'AddingItems' && cart.data.lines.length) {
      setShipping.mutate(shippingMethodId)
    }
  }, [shippingMethodId, cart.data?.id, cart.data?.state])

  if (cart.isLoading || options.isLoading) {
    return <Skeleton className="h-96 w-full" />
  }

  const order = cart.data
  if (!order || order.lines.length === 0) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Checkout</h1>
        <p className="text-muted-foreground">
          Your cart is empty. <Link to={paths.app.root.getHref()} className="text-primary underline">Keep shopping</Link>
        </p>
      </div>
    )
  }

  const placed = (code: string) => {
    navigate(paths.app.order.getHref(code, { placed: true }), { replace: true })
  }

  const onSubmit = (values: CheckoutForm) => {
    const emailAddress = values.emailAddress?.trim() ?? ''
    if (!user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddress)) {
      form.setError('emailAddress', { message: 'Enter an email address like name@example.com' })
      return
    }
    if (provinces.data?.length && !values.province) {
      form.setError('province', { message: `Choose a ${(PROVINCE_LABELS[values.countryCode] ?? 'state or province').toLowerCase()}` })
      return
    }
    const { shippingMethodId: methodId, emailAddress: _email, ...address } = values
    const guest = user ? undefined : { emailAddress, ...splitName(values.fullName), phoneNumber: values.phoneNumber || undefined }
    continueToPayment.mutate({ address, shippingMethodId: methodId, guest }, { onSuccess: setPrepared, onError: error => toast.error(error.message) })
  }

  const edit = () =>
    backToDetails.mutate(undefined, {
      onSuccess: () => setPrepared(undefined),
      onError: error => toast.error(error.message),
    })

  const total = formatMoney(order.totalWithTax, order.currencyCode)
  const shipTo = order.shippingAddress

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-8 lg:grid-cols-[1fr_380px]">
      <div className="space-y-8">
        <h1 className="text-2xl font-bold">Checkout</h1>
        {!prepared ? (
          <>
            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="font-semibold">Contact</h2>
                {!user && (
                  <button type="button" className="text-primary text-sm underline" onClick={() => signIn()}>
                    Sign in
                  </button>
                )}
              </div>
              {user ? (
                <p className="text-muted-foreground text-sm">Signed in as {user.emailAddress}</p>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="emailAddress">Email</Label>
                  <Input
                    id="emailAddress"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="off"
                    spellCheck={false}
                    {...form.register('emailAddress')}
                  />
                  {form.formState.errors.emailAddress && (
                    <p className="text-destructive text-sm">{form.formState.errors.emailAddress.message}</p>
                  )}
                </div>
              )}
            </section>

            <section className="space-y-4">
              <h2 className="font-semibold">Shipping address</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {TEXT_FIELDS.map(field => (
                  <div key={field.name} className={field.span ? 'space-y-2 sm:col-span-2' : 'space-y-2'}>
                    <Label htmlFor={field.name}>{field.label}</Label>
                    <Input id={field.name} autoComplete={field.autoComplete} {...form.register(field.name)} />
                    {form.formState.errors[field.name] && (
                      <p className="text-destructive text-sm">{form.formState.errors[field.name]?.message}</p>
                    )}
                  </div>
                ))}
                <div className="space-y-2">
                  <Label>Country</Label>
                  <Select
                    value={countryCode}
                    onValueChange={value => {
                      form.setValue('countryCode', value)
                      form.setValue('province', '')
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Country" />
                    </SelectTrigger>
                    <SelectContent>
                      {(options.data?.availableCountries ?? []).map(country => (
                        <SelectItem key={country.code} value={country.code}>
                          {country.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  {provinces.data?.length ? (
                    <>
                      <Label>{PROVINCE_LABELS[countryCode] ?? 'State or province'}</Label>
                      <Select value={form.watch('province') ?? ''} onValueChange={value => form.setValue('province', value, { shouldValidate: true })}>
                        <SelectTrigger className="w-full">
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
                    </>
                  ) : (
                    <>
                      <Label htmlFor="province">State / province (optional)</Label>
                      <Input id="province" autoComplete="address-level1" {...form.register('province')} />
                    </>
                  )}
                  {form.formState.errors.province && <p className="text-destructive text-sm">{form.formState.errors.province.message}</p>}
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <h2 className="font-semibold">Shipping method</h2>
              <RadioGroup value={shippingMethodId} onValueChange={value => form.setValue('shippingMethodId', value)}>
                {shippingMethods.map(method => (
                  <Label key={method.id} className="flex cursor-pointer items-center gap-3 rounded-md border p-3 font-normal">
                    <RadioGroupItem value={method.id} />
                    <span className="flex-1">{method.name}</span>
                    <span className="tabular-nums">{formatMoney(method.price, order.currencyCode)}</span>
                  </Label>
                ))}
              </RadioGroup>
              {form.formState.errors.shippingMethodId && (
                <p className="text-destructive text-sm">{form.formState.errors.shippingMethodId.message}</p>
              )}
            </section>
          </>
        ) : (
          <>
            <section className="flex items-start justify-between gap-4 rounded-md border p-4 text-sm">
              <div className="space-y-0.5">
                <p className="font-medium">Ships to</p>
                <p className="text-muted-foreground">
                  {[shipTo?.fullName, shipTo?.streetLine1, shipTo?.city, shipTo?.province, shipTo?.postalCode, shipTo?.countryCode]
                    .filter(Boolean)
                    .join(', ')}
                </p>
                <p className="text-muted-foreground">{order.shippingLines[0]?.shippingMethod.name}</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={edit} disabled={backToDetails.isPending}>
                Edit
              </Button>
            </section>
            <section className="space-y-4">
              <h2 className="font-semibold">Payment</h2>
              {prepared.card ? (
                <CardPayment intent={prepared.card} orderCode={order.code} total={total} onPaid={() => placed(order.code)} />
              ) : prepared.fallback ? (
                <div className="space-y-2">
                  <Button
                    type="button"
                    className="w-full"
                    disabled={recordPayment.isPending}
                    onClick={() =>
                      recordPayment.mutate(
                        { method: prepared.fallback!.code },
                        { onSuccess: paid => placed(paid?.code ?? order.code), onError: error => toast.error(error.message) },
                      )
                    }
                  >
                    {recordPayment.isPending ? 'Paying…' : `Pay ${total} with ${prepared.fallback.name}`}
                  </Button>
                  <p className="text-muted-foreground text-xs">Test store: no real payment is taken.</p>
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">This store can’t take payments yet.</p>
              )}
            </section>
          </>
        )}
      </div>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Order summary</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {order.lines.map(line => (
            <div key={line.id} className="flex justify-between gap-4">
              <span className="truncate">
                {line.quantity} × {line.productVariant.name}
              </span>
              <span className="tabular-nums">{formatMoney(line.linePrice, order.currencyCode)}</span>
            </div>
          ))}
          <Separator />
          <Row label="Subtotal" value={formatMoney(order.subTotal, order.currencyCode)} />
          <Row label="Shipping" value={order.shippingLines.length ? formatMoney(order.shipping, order.currencyCode) : '—'} />
          <Row label="Tax" value={formatMoney(order.totalWithTax - order.total, order.currencyCode)} />
          <Separator />
          <Row label="Total" value={total} strong />
          {!prepared && (
            <Button type="submit" className="w-full" disabled={continueToPayment.isPending || setShipping.isPending || backToDetails.isPending}>
              {continueToPayment.isPending ? 'One moment…' : 'Continue to payment'}
            </Button>
          )}
        </CardContent>
      </Card>
    </form>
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
