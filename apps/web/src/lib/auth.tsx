import { ReactNode, useCallback, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PageSpinner } from '@/components/page-status'
import { accountsUrl, useAuthConfig } from '@/lib/accounts'
import { setOnUnauthorized } from '@/lib/api-client'
import { useUser, authKeys, User } from '@/lib/api/auth'

export type { User }

export function useAuth() {
  const { data: user, isLoading } = useUser()

  return {
    user: user ?? null,
    isAuthenticated: !!user,
    isLoading,
  }
}

export function useSignIn() {
  const config = useAuthConfig()
  return useCallback(
    (returnUrl: string = window.location.href) =>
      window.location.assign(accountsUrl(config, 'signin', 'shopper', returnUrl)),
    [config],
  )
}

export function AuthSetup({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()

  useEffect(() => {
    setOnUnauthorized(() => {
      queryClient.setQueryData(authKeys.me(), null)
    })
  }, [queryClient])

  return <>{children}</>
}

export function AuthGuard({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth()
  const signIn = useSignIn()

  useEffect(() => {
    if (!isLoading && !isAuthenticated) signIn()
  }, [isAuthenticated, isLoading, signIn])

  if (!isAuthenticated) {
    return <PageSpinner />
  }

  return <>{children}</>
}
