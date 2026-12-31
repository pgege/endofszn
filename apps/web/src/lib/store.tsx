import { useQuery } from '@tanstack/react-query'
import { createContext, ReactNode, useContext, useEffect, useMemo } from 'react'
import { api } from '@/lib/api-client'
import { createShopClient, ShopRequest } from '@/lib/shop-api'

export type Storefront = {
  code: string
  token: string
  name: string
  currencyCode: string
  url: string
}

type StorefrontResponse = Storefront & { redirectTo?: string; stores?: Storefront[] }

type StoreContextValue = {
  store: Storefront
  stores: Storefront[]
  shop: ShopRequest
}

const StoreContext = createContext<StoreContextValue | null>(null)

export function StoreProvider({ children, storeCode }: { children: ReactNode; storeCode?: string }) {
  const { data, error, refetch } = useQuery({
    queryKey: ['storefront', storeCode ?? null],
    queryFn: () => api.get<StorefrontResponse>('/api/storefront', storeCode ? { store: storeCode } : undefined, { skipUnauthorizedCallback: true }),
    staleTime: Infinity,
    retry: 2,
  })

  // A store is shown only at its address, where the edge serves its live design and sends the rest here. Reached any
  // other way (the web app's own port locally), go to the address, so a store with a live design never shows this one.
  const redirectTo = data?.redirectTo ?? (data && !storeCode && new URL(data.url).origin !== window.location.origin ? data.url : undefined)
  useEffect(() => {
    if (redirectTo) {
      const { pathname, search, hash } = window.location
      window.location.replace(new URL(`${pathname}${search}${hash}`, redirectTo))
    }
  }, [redirectTo])

  const value = useMemo<StoreContextValue | null>(() => {
    if (!data || redirectTo) return null
    const { stores, ...store } = data
    return { store, stores: stores ?? [], shop: createShopClient(store.token) }
  }, [data, redirectTo])

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-4 text-center">
        <p className="text-lg font-medium">This store is unavailable right now</p>
        <button className="text-sm text-primary underline" onClick={() => refetch()}>
          Try again
        </button>
      </div>
    )
  }

  if (!value) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    )
  }

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const value = useContext(StoreContext)
  if (!value) {
    throw new Error('useStore must be used inside StoreProvider')
  }
  return value
}