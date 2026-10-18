import { QueryClient, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router-dom'

import { paths } from '@/config/paths'
import { AuthGuard } from '@/lib/auth'
import { AppLayout } from '@/components/layouts/app-layout'
import { CheckoutLayout } from '@/features/checkout/components/checkout-layout'

export const convert = (queryClient: QueryClient) => (m: any) => {
  const { clientLoader, clientAction, default: Component, ...rest } = m
  return {
    ...rest,
    loader: clientLoader?.(queryClient),
    action: clientAction?.(queryClient),
    Component,
  }
}

export const createAppRouter = (queryClient: QueryClient) =>
  createBrowserRouter([
    {
      element: <AppLayout />,
      children: [
        {
          path: paths.app.root.path,
          lazy: () => import('./routes/app/home').then(convert(queryClient)),
        },
        {
          path: paths.app.shop.path,
          lazy: () => import('./routes/app/shop').then(convert(queryClient)),
        },
        {
          path: paths.app.page.path,
          lazy: () => import('./routes/app/page').then(convert(queryClient)),
        },
        {
          path: paths.app.product.path,
          lazy: () => import('./routes/app/product').then(convert(queryClient)),
        },
        {
          path: paths.app.cart.path,
          lazy: () => import('./routes/app/cart').then(convert(queryClient)),
        },
        {
          path: paths.app.findOrder.path,
          lazy: () => import('./routes/app/find-order').then(convert(queryClient)),
        },
        {
          path: paths.app.order.path,
          lazy: () => import('./routes/app/order').then(convert(queryClient)),
        },
        {
          element: (
            <AuthGuard>
              <Outlet />
            </AuthGuard>
          ),
          children: [
            {
              path: paths.app.orders.path,
              lazy: () => import('./routes/app/orders').then(convert(queryClient)),
            },
          ],
        },
      ],
    },
    {
      element: <CheckoutLayout />,
      children: [
        {
          path: paths.app.checkout.path,
          lazy: () => import('./routes/app/checkout').then(convert(queryClient)),
        },
      ],
    },
    {
      path: paths.auth.complete.path,
      lazy: () => import('./routes/auth/complete').then(convert(queryClient)),
    },
    {
      path: '*',
      lazy: () => import('./routes/not-found').then(convert(queryClient)),
    },
  ])

export const AppRouter = () => {
  const queryClient = useQueryClient()
  const router = useMemo(() => createAppRouter(queryClient), [queryClient])
  return <RouterProvider router={router} />
}
