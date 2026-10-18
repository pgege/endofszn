import { useQuery } from '@tanstack/react-query'
import { createContext, ReactNode, useContext } from 'react'
import { PageMessage, PageSpinner } from '@/components/page-status'
import { api } from '@/lib/api-client'

export type Audience = 'merchant' | 'shopper'

export type AudienceSettings = {
  issuer: string
  clientId: string
  scopes: string
  logoutUrl: string | null
}

export type AuthConfig = {
  accountsOrigin: string
  adminOrigin: string
  checkoutOrigin: string
  audiences: Record<Audience, AudienceSettings>
}

const AuthConfigContext = createContext<AuthConfig | null>(null)

export function AuthConfigProvider({ children }: { children: ReactNode }) {
  const { data, error, refetch } = useQuery({
    queryKey: ['auth-config'],
    queryFn: () => api.get<AuthConfig>('/api/auth/config', undefined, { skipUnauthorizedCallback: true }),
    staleTime: Infinity,
    retry: 2,
  })

  if (error) {
    return (
      <PageMessage title="EndofSzn is unavailable right now">
        <button className="text-sm text-primary underline" onClick={() => refetch()}>
          Try again
        </button>
      </PageMessage>
    )
  }
  if (!data) {
    return <PageSpinner />
  }
  return <AuthConfigContext.Provider value={data}>{children}</AuthConfigContext.Provider>
}

export function useAuthConfig() {
  const value = useContext(AuthConfigContext)
  if (!value) {
    throw new Error('useAuthConfig must be used inside AuthConfigProvider')
  }
  return value
}

export function parseAudience(value: string | null | undefined): Audience | null {
  return value === 'merchant' || value === 'shopper' ? value : null
}

export function accountsUrl(config: AuthConfig, page: 'signin' | 'signout', audience: Audience, returnUrl: string) {
  return `${config.accountsOrigin}/${page}?${new URLSearchParams({ audience, return: returnUrl })}`
}
