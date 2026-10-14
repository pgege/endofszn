import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accountsUrl, useAuthConfig } from '@/lib/accounts'
import { api } from '@/lib/api-client'
import { unwrap } from '@/lib/shop-api'
import { useStore } from '@/lib/store'

export type User = {
  id: string
  emailAddress: string
  firstName: string
  lastName: string
}

const CUSTOMER_FIELDS = `id emailAddress firstName lastName`

const ACTIVE_CUSTOMER = `query ActiveCustomer { activeCustomer { ${CUSTOMER_FIELDS} } }`

const AUTHENTICATE = `
  mutation Authenticate($idToken: String!) {
    authenticate(input: { oidc: { idToken: $idToken } }, rememberMe: true) {
      __typename
      ... on CurrentUser { id }
      ... on ErrorResult { errorCode message }
    }
  }
`

const LOGOUT = `mutation Logout { logout { success } }`

const KEEP_ON_SIGN_IN = new Set(['storefront', 'auth-config'])

export const authKeys = {
  all: ['auth'] as const,
  me: () => [...authKeys.all, 'me'] as const,
}

export function useUser() {
  const { shop } = useStore()
  return useQuery({
    queryKey: authKeys.me(),
    queryFn: async () => (await shop<{ activeCustomer: User | null }>(ACTIVE_CUSTOMER)).activeCustomer,
    retry: false,
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  })
}

export function useCompleteSignIn() {
  const { shop } = useStore()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (code: string) => {
      const { idToken } = await api.post<{ idToken: string }>(
        '/api/auth/handoff/redeem',
        { code },
        { skipUnauthorizedCallback: true },
      )
      const { authenticate } = await shop<{ authenticate: { __typename: 'CurrentUser'; id: string } }>(AUTHENTICATE, {
        idToken,
      })
      unwrap(authenticate)
      return (await shop<{ activeCustomer: User | null }>(ACTIVE_CUSTOMER)).activeCustomer
    },
    onSuccess: user => {
      queryClient.removeQueries({ predicate: query => !KEEP_ON_SIGN_IN.has(String(query.queryKey[0])) })
      queryClient.setQueryData(authKeys.me(), user)
    },
  })
}

export function useSignOut() {
  const { shop } = useStore()
  const config = useAuthConfig()

  return useMutation({
    mutationFn: async () => {
      await shop(LOGOUT)
    },
    onSettled: () => {
      window.location.assign(accountsUrl(config, 'signout', 'shopper', `${window.location.origin}/`))
    },
  })
}
