import { useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { PageMessage, PageSpinner } from '@/components/page-status'
import { Button } from '@/components/ui/button'
import { useCompleteSignIn } from '@/lib/api/auth'
import { useSignIn } from '@/lib/auth'

function safeReturnPath(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/'
}

export default function CompleteSignIn() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const signIn = useSignIn()
  const complete = useCompleteSignIn()
  const started = useRef(false)
  const returnPath = safeReturnPath(params.get('return'))

  useEffect(() => {
    if (started.current) return
    started.current = true
    const code = params.get('code')
    if (!code) {
      navigate(returnPath, { replace: true })
      return
    }
    complete.mutate(code, { onSuccess: () => navigate(returnPath, { replace: true }) })
  }, [complete, navigate, params, returnPath])

  if (complete.isError) {
    return (
      <PageMessage title="Sign-in didn't finish">
        <p className="text-sm text-muted-foreground">{complete.error.message}</p>
        <Button size="sm" onClick={() => signIn(`${window.location.origin}${returnPath}`)}>
          Try again
        </Button>
      </PageMessage>
    )
  }
  return <PageSpinner />
}
