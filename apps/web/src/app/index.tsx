import { lazy, Suspense, useEffect } from 'react'
import { PageSpinner } from '@/components/page-status'
import { AnalyticsProvider } from '@/features/analytics/analytics-provider'
import { DesignTheme } from '@/features/design/components/design-theme'
import { useAuthConfig } from '@/lib/accounts'
import { AuthSetup } from '@/lib/auth'
import { StoreProvider } from '@/lib/store'
import { AppProvider } from './provider'
import { AppRouter } from './router'

const AccountsApp = lazy(() => import('@/features/accounts/accounts-app').then(m => ({ default: m.AccountsApp })))
const CheckoutHost = lazy(() => import('@/features/checkout/checkout-host').then(m => ({ default: m.CheckoutHost })))

function Redirect({ to }: { to: string }) {
  useEffect(() => window.location.replace(to), [to])
  return <PageSpinner />
}

function HostApp() {
  const config = useAuthConfig()
  const origin = window.location.origin

  if (origin === config.accountsOrigin) {
    return (
      <Suspense fallback={<PageSpinner />}>
        <AccountsApp />
      </Suspense>
    )
  }
  if (origin === config.adminOrigin) {
    return <Redirect to="/dashboard/" />
  }
  if (origin === config.checkoutOrigin) {
    return (
      <Suspense fallback={<PageSpinner />}>
        <CheckoutHost />
      </Suspense>
    )
  }
  return (
    <StoreProvider>
      <AnalyticsProvider>
        <DesignTheme />
        <AuthSetup>
          <AppRouter />
        </AuthSetup>
      </AnalyticsProvider>
    </StoreProvider>
  )
}

export function App() {
  return (
    <AppProvider>
      <HostApp />
    </AppProvider>
  )
}
