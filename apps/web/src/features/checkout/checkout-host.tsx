import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { createBrowserRouter, RouterProvider, useNavigate, useParams } from 'react-router-dom'
import { convert } from '@/app/router'
import { PageSpinner } from '@/components/page-status'
import { paths } from '@/config/paths'
import { AnalyticsProvider } from '@/features/analytics/analytics-provider'
import { BrandTheme } from '@/features/brand/components/brand-theme'
import { AuthSetup } from '@/lib/auth'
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
    mutate(code, { onSuccess: () => navigate(paths.app.checkout.getHref(), { replace: true }) })
  }, [code, mutate, navigate])

  if (redeem.isError) {
    return (
      <div className="mx-auto max-w-md space-y-3 py-16 text-center">
        <h1 className="text-2xl font-bold">This checkout link can’t be used</h1>
        <p className="text-muted-foreground">{redeem.error.message}</p>
        <a href={store.url} className="text-primary underline underline-offset-4">
          Back to {store.name}
        </a>
      </div>
    )
  }
  return <PageSpinner />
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
