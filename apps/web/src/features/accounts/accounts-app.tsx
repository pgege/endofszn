import { useQuery } from '@tanstack/react-query'
import { ErrorResponse } from 'oidc-client-ts'
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createBrowserRouter, RouterProvider, useParams, useSearchParams } from 'react-router-dom'
import { Logo } from '@/components/logo'
import { PageSpinner } from '@/components/page-status'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { accountsUrl, Audience, parseAudience, useAuthConfig } from '@/lib/accounts'
import { api, ApiError } from '@/lib/api-client'
import { providerSignOutUrl, resolveReturnTarget, SIGNED_OUT_RETURN_KEY, userManager } from './oidc'

function AccountsShell({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-8 p-4">
      <Logo variant="full" size="lg" />
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        {children && <CardContent className="flex flex-col gap-3">{children}</CardContent>}
      </Card>
    </div>
  )
}

function InvalidLink() {
  return <AccountsShell title="This sign-in link isn't valid" description="Go back to the store or dashboard and try again." />
}

function SignInPage() {
  const config = useAuthConfig()
  const [params] = useSearchParams()
  const audience = parseAudience(params.get('audience'))
  const returnValue = params.get('return')
  const [starting, setStarting] = useState(false)
  const target = useQuery({
    queryKey: ['return-target', audience, returnValue],
    queryFn: () => (audience ? resolveReturnTarget(config, audience, returnValue) : null),
    staleTime: Infinity,
  })

  if (target.isLoading) return <PageSpinner />
  if (!audience || !target.data) return <InvalidLink />
  const { url, label } = target.data

  const start = () => {
    setStarting(true)
    userManager(config, audience)
      .signinRedirect({ state: { returnUrl: url } })
      .catch(() => setStarting(false))
  }

  return (
    <AccountsShell
      title={audience === 'merchant' ? 'EndofSzn for merchants' : `Sign in to ${label}`}
      description={
        audience === 'merchant'
          ? 'Sign in or create an account to open your dashboard.'
          : 'Sign in or create an account to keep shopping.'
      }
    >
      <Button onClick={start} disabled={starting}>
        Continue
      </Button>
      {audience === 'shopper' && (
        <Button variant="ghost" asChild>
          <a href={url}>Back to {label}</a>
        </Button>
      )}
    </AccountsShell>
  )
}

function failureMessage(error: unknown) {
  if (error instanceof ErrorResponse && error.error === 'access_denied') return 'Sign-in was cancelled.'
  if (error instanceof ApiError) return error.message
  return "Sign-in didn't complete. Please try again."
}

function CallbackPage() {
  const config = useAuthConfig()
  const audience = parseAudience(useParams().audience)
  const [failure, setFailure] = useState<{ message: string; retry?: string } | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current || !audience) return
    started.current = true
    const manager = userManager(config, audience)
    let returnUrl: string | undefined
    manager
      .signinRedirectCallback()
      .then(async user => {
        returnUrl = (user.state as { returnUrl?: string } | undefined)?.returnUrl
        const { redirectUrl } = await api.post<{ redirectUrl: string }>(
          '/api/auth/handoff',
          { audience, idToken: user.id_token, returnUrl },
          { skipUnauthorizedCallback: true },
        )
        await manager.removeUser()
        window.location.replace(redirectUrl)
      })
      .catch((error: unknown) => {
        returnUrl ??= error instanceof ErrorResponse ? (error.state as { returnUrl?: string } | undefined)?.returnUrl : undefined
        setFailure({
          message: failureMessage(error),
          retry: returnUrl ? accountsUrl(config, 'signin', audience, returnUrl) : undefined,
        })
      })
  }, [audience, config])

  if (!audience) return <InvalidLink />
  if (!failure) return <PageSpinner />
  return (
    <AccountsShell title="Sign-in didn't finish" description={failure.message}>
      {failure.retry && (
        <Button asChild>
          <a href={failure.retry}>Try again</a>
        </Button>
      )}
    </AccountsShell>
  )
}

function SignOutPage() {
  const config = useAuthConfig()
  const [params] = useSearchParams()
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const audience: Audience = parseAudience(params.get('audience')) ?? 'shopper'
    resolveReturnTarget(config, audience, params.get('return'))
      .then(target => {
        if (target) sessionStorage.setItem(SIGNED_OUT_RETURN_KEY, target.url)
        else sessionStorage.removeItem(SIGNED_OUT_RETURN_KEY)
        return providerSignOutUrl(config, audience)
      })
      .then(url => window.location.replace(url))
      .catch(() => window.location.replace('/auth/signed-out'))
  }, [config, params])

  return <PageSpinner />
}

function SignedOutPage() {
  const [target] = useState(() => sessionStorage.getItem(SIGNED_OUT_RETURN_KEY))

  useEffect(() => {
    if (target) {
      sessionStorage.removeItem(SIGNED_OUT_RETURN_KEY)
      window.location.replace(target)
    }
  }, [target])

  if (target) return <PageSpinner />
  return <AccountsShell title="You're signed out" description="You can close this tab." />
}

function AccountsHome() {
  const config = useAuthConfig()
  return (
    <AccountsShell title="EndofSzn accounts" description="Sign in to manage your store.">
      <Button asChild>
        <a href={accountsUrl(config, 'signin', 'merchant', `${config.adminOrigin}/dashboard/`)}>Merchant sign in</a>
      </Button>
    </AccountsShell>
  )
}

export function AccountsApp() {
  const router = useMemo(
    () =>
      createBrowserRouter([
        { path: '/signin', element: <SignInPage /> },
        { path: '/signout', element: <SignOutPage /> },
        { path: '/auth/:audience/callback', element: <CallbackPage /> },
        { path: '/auth/signed-out', element: <SignedOutPage /> },
        { path: '*', element: <AccountsHome /> },
      ]),
    [],
  )
  return <RouterProvider router={router} />
}
