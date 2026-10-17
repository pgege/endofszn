import { Lock } from 'lucide-react'
import { Link, Outlet } from 'react-router-dom'
import { Logo } from '@/components/logo'
import { paths } from '@/config/paths'
import { CheckoutSettings, useStorefrontCheckout } from '@/features/checkout/api'
import { useStore } from '@/lib/store'

const POLICY_LINKS: Array<{ key: keyof CheckoutSettings; label: string }> = [
  { key: 'refundPolicyUrl', label: 'Refund policy' },
  { key: 'shippingPolicyUrl', label: 'Shipping' },
  { key: 'privacyPolicyUrl', label: 'Privacy policy' },
  { key: 'termsUrl', label: 'Terms of service' },
]

function CheckoutFooter() {
  const { data } = useStorefrontCheckout()
  const settings = data?.settings
  if (!settings) return null
  const links = POLICY_LINKS.filter(link => settings[link.key])
  const support = [settings.supportEmail, settings.supportPhone].filter(Boolean)
  if (!links.length && !support.length) return null
  return (
    <footer className="border-t">
      <div className="container mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm sm:flex-row sm:items-center sm:justify-between">
        {links.length > 0 && (
          <nav aria-label="Store policies" className="flex flex-wrap gap-x-5 gap-y-2">
            {links.map(link => (
              <a key={link.key} href={settings[link.key] as string} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                {link.label}
              </a>
            ))}
          </nav>
        )}
        {support.length > 0 && (
          <p className="text-muted-foreground">
            Questions?{' '}
            {settings.supportEmail && (
              <a href={`mailto:${settings.supportEmail}`} className="underline underline-offset-4">
                {settings.supportEmail}
              </a>
            )}
            {settings.supportEmail && settings.supportPhone && ' · '}
            {settings.supportPhone && (
              <a href={`tel:${settings.supportPhone.replace(/[^0-9+]/g, '')}`} className="underline underline-offset-4">
                {settings.supportPhone}
              </a>
            )}
          </p>
        )}
      </div>
    </footer>
  )
}

export function CheckoutLayout() {
  const { store } = useStore()
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b">
        <div className="container mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <Link to={paths.app.root.getHref()} className="flex items-center gap-3" aria-label={`${store.name}, back to the store`}>
            <Logo variant="icon" size="md" />
            <span className="font-semibold">{store.name}</span>
          </Link>
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm">
            <Lock className="size-4" aria-hidden="true" /> Secure checkout
          </span>
        </div>
      </header>
      <main className="container mx-auto w-full max-w-6xl flex-1 px-4 lg:py-10">
        <Outlet />
      </main>
      <CheckoutFooter />
    </div>
  )
}
