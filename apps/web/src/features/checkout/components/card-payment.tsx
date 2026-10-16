import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { loadStripe } from '@stripe/stripe-js'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { paths } from '@/config/paths'
import { StripePaymentIntent, useRecordPayment } from '@/features/checkout/api'

type CardPaymentProps = {
  intent: StripePaymentIntent
  orderCode: string
  total: string
  onPaid: () => void
}

export function CardPayment({ intent, orderCode, total, onPaid }: CardPaymentProps) {
  const stripe = useMemo(
    () => loadStripe(intent.publishableKey, { stripeAccount: intent.stripeAccountId }),
    [intent.publishableKey, intent.stripeAccountId],
  )
  const dark = document.documentElement.classList.contains('dark')
  return (
    <Elements stripe={stripe} options={{ clientSecret: intent.clientSecret, appearance: { theme: dark ? 'night' : 'stripe' } }}>
      <CardForm intent={intent} orderCode={orderCode} total={total} onPaid={onPaid} />
    </Elements>
  )
}

function CardForm({ intent, orderCode, total, onPaid }: CardPaymentProps) {
  const stripe = useStripe()
  const elements = useElements()
  const record = useRecordPayment()
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState<string>()

  const pay = async () => {
    if (!stripe || !elements) return
    setPaying(true)
    setError(undefined)
    const returnUrl = new URL(paths.app.order.getHref(orderCode), window.location.origin)
    returnUrl.searchParams.set('pay', intent.paymentMethodCode)
    const result = await stripe.confirmPayment({ elements, confirmParams: { return_url: returnUrl.toString() }, redirect: 'if_required' })
    if (result.error) {
      setError(result.error.message ?? 'The card was not charged')
      setPaying(false)
      return
    }
    try {
      await record.mutateAsync({ method: intent.paymentMethodCode, paymentIntentId: result.paymentIntent.id })
      onPaid()
    } catch (err) {
      setError((err as Error).message)
      setPaying(false)
    }
  }

  return (
    <div className="space-y-4">
      <PaymentElement options={{ layout: 'tabs' }} />
      {error && <p className="text-destructive text-sm">{error}</p>}
      <Button type="button" className="w-full" disabled={!stripe || !elements || paying} onClick={pay}>
        {paying ? 'Paying…' : `Pay ${total}`}
      </Button>
    </div>
  )
}
