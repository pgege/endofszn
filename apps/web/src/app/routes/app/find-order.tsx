import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { paths } from '@/config/paths'
import { useFindOrder } from '@/features/orders/api'

export default function FindOrderPage() {
  const navigate = useNavigate()
  const find = useFindOrder()
  const [code, setCode] = useState('')
  const [emailAddress, setEmailAddress] = useState('')
  const [notFound, setNotFound] = useState(false)

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setNotFound(false)
    find.mutate(
      { code: code.trim(), emailAddress: emailAddress.trim() },
      { onSuccess: link => (link ? navigate(paths.app.order.getHref(link.code, { token: link.token })) : setNotFound(true)) },
    )
  }

  return (
    <div className="mx-auto max-w-md space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Find my order</h1>
        <p className="text-muted-foreground text-sm">
          Enter the order number from your confirmation email and the email address you used at checkout.
        </p>
      </div>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="order-code">Order number</Label>
          <Input
            id="order-code"
            value={code}
            onChange={event => setCode(event.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="text-base sm:text-sm"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="order-email">Email</Label>
          <Input
            id="order-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            value={emailAddress}
            onChange={event => setEmailAddress(event.target.value)}
            className="text-base sm:text-sm"
          />
        </div>
        <div aria-live="polite">
          {notFound && (
            <p className="text-destructive text-sm">We couldn’t find an order with that number and email. Check both and try again.</p>
          )}
          {find.error && <p className="text-destructive text-sm">{find.error.message}</p>}
        </div>
        <Button type="submit" className="w-full" disabled={find.isPending || !code.trim() || !emailAddress.trim()}>
          {find.isPending ? 'Looking…' : 'Find my order'}
        </Button>
      </form>
    </div>
  )
}
