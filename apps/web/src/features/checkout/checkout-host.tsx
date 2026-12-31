import { useQueryClient } from '@tanstack/react-query'
import { ReactNode, useEffect, useMemo, useRef } from 'react'
import { createBrowserRouter, Outlet, RouterProvider, useNavigate, useParams } from 'react-router-dom'
import { convert } from '@/app/router'
import { PageSpinner } from '@/components/page-status'
import { paths } from '@/config/paths'
import { AnalyticsProvider } from '@/features/analytics/analytics-provider'
import { BrandTheme } from '@/features/brand/components/brand-theme'
import { AuthSetup, useAuth } from '@/lib/auth'
import { StoreProvider, useStore } from '@/lib/store'
import { useRedeemCheckoutLink } from './api'
import { CheckoutLayout } from './components/checkout-layout'

function Redeem() {
  const { code } = useParams()
  const navigate = useNavigate()
  const { store } = useStore()
  const redeem = useRedeemCheckoutLink()
  const { mutate } = redeem
  // A link works once, so it's redeemed once per code: React runs effects twice in development, and the second
  // redemption's "already used" would otherwise replace the first one's success.
  const redeemed = useRef<string>(undefined)

  useEffect(() => {
    if (!code || redeemed.current === code) return
    redeemed.current = code
    mutate(code, {
      onSuccess: ({ page }) => navigate(page === 'ORDERS' ? paths.app.orders.getHref() : paths.app.checkout.getHref(), { replace: true }),
    })
  }, [code, mutate, navigate])

  if (redeem.isError) {
    return (
      <div className="mx-auto max-w-md space-y-3 py-16 text-center">
        <h1 className="text-2xl font-bold">This link can’t be used</h1>
        <p className="text-muted-foreground">{redeem.error.message}</p>
        <a href={store.url} className="text-primary underline underline-offset-4">
          Back to {store.name}
        </a>
      </div>
    )
  }
  return <PageSpinner />
}

/** A shopper's orders need their session from the store (a link from createOrdersLink); there's no sign-in here. */
function SignedIn({ children }: { children: ReactNode }) {
  const { store } = useStore()
  const { isAuthenticated, isLoading } = useAuth()
  if (isLoading) return <PageSpinner />
  if (isAuthenticated) return <>{children}</>
  return (
    <div className="mx-auto max-w-md space-y-3 py-16 text-center">
      <h1 className="text-2xl font-bold">Sign in at {store.name} to see your orders</h1>
      <p className="text-muted-foreground">Or find one order with its code and the email you used.</p>
      <div className="flex justify-center gap-4">
        <a href={store.url} className="text-primary underline underline-offset-4">
          Back to {store.name}
        </a>
        <a href={`/${encodeURIComponent(store.code)}${paths.app.findOrder.getHref()}`} className="text-primary underline underline-offset-4">
          Find my order
        </a>
      </div>
    </div>
  )
}

function BackToStore() {
  const { store } = useStore()
  useEffect(() => window.location.replace(store.url), [store.url])
  return <PageSpinner />
}

function CheckoutHostRouter({ storeCode }: { storeCode: string }) {
  const queryClient = useQueryClient()
  const router = useMemo(
    () =>
      createBrowserRouter(
        [
          {
            element: <CheckoutLayout />,
            children: [
              { path: '/c/:code', element: <Redeem /> },
              { path: paths.app.checkout.path, lazy: () => import('@/app/routes/app/checkout').then(convert(queryClient)) },
              { path: paths.app.findOrder.path, lazy: () => import('@/app/routes/app/find-order').then(convert(queryClient)) },
              {
                path: paths.app.orders.path,
                element: (
                  <SignedIn>
                    <Outlet />
                  </SignedIn>
                ),
                children: [{ index: true, lazy: () => import('@/app/routes/app/orders').then(convert(queryClient)) }],
              },
              { path: paths.app.order.path, lazy: () => import('@/app/routes/app/order').then(convert(queryClient)) },
            ],
          },
          { path: '*', element: <BackToStore /> },
        ],
        { basename: `/${storeCode}` },
      ),
    [queryClient, storeCode],
  )
  return <RouterProvider router={router} />
}

export function CheckoutHost() {
  const storeCode = window.location.pathname.split('/').filter(Boolean)[0]
  if (!storeCode) {
    return <p className="p-8 text-center text-sm text-muted-foreground">Open the checkout from a store.</p>
  }
  return (
    <StoreProvider storeCode={storeCode}>
      <AnalyticsProvider>
        <BrandTheme />
        <AuthSetup>
          <CheckoutHostRouter storeCode={storeCode} />
        </AuthSetup>
      </AnalyticsProvider>
    </StoreProvider>
  )
}
