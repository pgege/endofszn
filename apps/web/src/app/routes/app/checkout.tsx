import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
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
import { useCart } from '@/features/cart/api'
import { useCheckoutOptions, usePlaceOrder, useSetShippingMethod } from '@/features/checkout/api'
import { useAuth } from '@/lib/auth'
import { formatMoney } from '@/lib/shop-api'
import { useStore } from '@/lib/store'

const checkoutSchema = z.object({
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
  { name: 'province', label: 'State / province', autoComplete: 'address-level1' },
  { name: 'postalCode', label: 'Postal code', autoComplete: 'postal-code' },
  { name: 'phoneNumber', label: 'Phone (optional)', autoComplete: 'tel' },
]

export default function CheckoutPage() {
  const { user } = useAuth()
  const { store } = useStore()
  const navigate = useNavigate()
  const cart = useCart()
  const options = useCheckoutOptions()
  const setShipping = useSetShippingMethod()
  const placeOrder = usePlaceOrder()

  const form = useForm<CheckoutForm>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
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

  const shippingMethods = options.data?.eligibleShippingMethods ?? []
  const shippingMethodId = form.watch('shippingMethodId')

  useEffect(() => {
    if (!form.getValues('shippingMethodId') && shippingMethods[0]) {
      form.setValue('shippingMethodId', shippingMethods[0].id)
    }
  }, [form, shippingMethods])

  useEffect(() => {
    const current = cart.data?.shippingLines[0]?.shippingMethod.id
    if (shippingMethodId && current !== shippingMethodId && cart.data?.lines.length) {
      setShipping.mutate(shippingMethodId)
    }
  }, [shippingMethodId, cart.data?.id])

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

  const paymentMethod = options.data?.eligiblePaymentMethods.find(method => method.isEligible)

  const onSubmit = (values: CheckoutForm) => {
    if (!paymentMethod) {
      toast.error('This store has no payment method available')
      return
    }
    const { shippingMethodId: methodId, ...address } = values
    placeOrder.mutate(
      { address, shippingMethodId: methodId, paymentMethodCode: paymentMethod.code },
      {
        onSuccess: placed => {
          toast.success(`Order ${placed.code} placed`)
          navigate(paths.app.order.getHref(placed.code), { replace: true })
        },
        onError: error => toast.error(error.message),
      },
    )
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-8 lg:grid-cols-[1fr_380px]">
      <div className="space-y-8">
        <h1 className="text-2xl font-bold">Checkout</h1>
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
              <Select value={form.watch('countryCode')} onValueChange={value => form.setValue('countryCode', value)}>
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
          <Row label="Total" value={formatMoney(order.totalWithTax, order.currencyCode)} strong />
          <Button type="submit" className="w-full" disabled={placeOrder.isPending || setShipping.isPending}>
            {placeOrder.isPending ? 'Placing order…' : `Pay with ${paymentMethod?.name ?? 'card'}`}
          </Button>
          <p className="text-muted-foreground text-xs">Test store: no real payment is taken.</p>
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
