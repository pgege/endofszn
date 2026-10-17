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
    shop: {
      path: '/shop',
      getHref: (collection?: string) => (collection ? `/shop?collection=${encodeURIComponent(collection)}` : '/shop'),
    },
    page: {
      path: '/pages/:slug',
      getHref: (slug: string) => `/pages/${encodeURIComponent(slug)}`,
    },
    product: {
      path: '/products/:slug',
      getHref: (slug: string) => `/products/${encodeURIComponent(slug)}`,
    },
    checkout: {
      path: '/checkout',
      getHref: () => '/checkout',
    },
    cart: {
      path: '/cart',
      getHref: () => '/cart',
    },
    orders: {
      path: '/orders',
      getHref: () => '/orders',
    },
    findOrder: {
      path: '/orders/find',
      getHref: () => '/orders/find',
    },
    order: {
      path: '/orders/:code',
      getHref: (code: string, options: { token?: string; placed?: boolean } = {}) => {
        const params = new URLSearchParams()
        if (options.token) params.set('token', options.token)
        if (options.placed) params.set('placed', '1')
        const query = params.toString()
        return `/orders/${encodeURIComponent(code)}${query ? `?${query}` : ''}`
      },
    },
  },
} as const
