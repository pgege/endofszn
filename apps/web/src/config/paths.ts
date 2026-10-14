export const paths = {
  auth: {
    complete: {
      path: '/auth/complete',
    },
  },

  app: {
    root: {
      path: '/',
      getHref: () => '/',
    },
    product: {
      path: '/products/:slug',
      getHref: (slug: string) => `/products/${encodeURIComponent(slug)}`,
    },
    checkout: {
      path: '/checkout',
      getHref: () => '/checkout',
    },
    orders: {
      path: '/orders',
      getHref: () => '/orders',
    },
    order: {
      path: '/orders/:code',
      getHref: (code: string) => `/orders/${encodeURIComponent(code)}`,
    },
  },
} as const
