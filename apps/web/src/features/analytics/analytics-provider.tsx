import { useQuery } from '@tanstack/react-query'
import { createContext, ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useStore } from '@/lib/store'
import { configureAnalytics, ConsentChoice, FunnelEvent, NOT_COUNTED, saveConsent, storedConsent, track } from './tracker'

const STOREFRONT_ANALYTICS = 'query StorefrontAnalytics { storefrontAnalytics { consentRequired } }'

type AnalyticsContextValue = { allowed: boolean; reopen: () => void }

const AnalyticsContext = createContext<AnalyticsContextValue>({ allowed: false, reopen: () => undefined })

export function AnalyticsProvider({ children }: { children: ReactNode }) {
  const { store, shop } = useStore()
  const [choice, setChoice] = useState<ConsentChoice | null>(storedConsent)
  const [asking, setAsking] = useState(false)
  const settings = useQuery({
    queryKey: ['analytics', 'settings'],
    queryFn: async () => (await shop<{ storefrontAnalytics: { consentRequired: boolean } }>(STOREFRONT_ANALYTICS)).storefrontAnalytics,
    staleTime: Infinity,
    enabled: !NOT_COUNTED,
  })
  const required = settings.data?.consentRequired
  const allowed = choice === 'granted' ? true : choice === 'denied' ? false : required === undefined ? null : !required

  useLayoutEffect(() => {
    if (allowed !== null) configureAnalytics(store.token, allowed)
  }, [store.token, allowed])

  const choose = useCallback((next: ConsentChoice) => {
    saveConsent(next)
    setChoice(next)
    setAsking(false)
  }, [])
  const value = useMemo(() => ({ allowed: allowed === true && !NOT_COUNTED, reopen: () => setAsking(true) }), [allowed])
  const show = !NOT_COUNTED && (asking || (required === true && !choice))

  return (
    <AnalyticsContext.Provider value={value}>
      {children}
      {show && <ConsentBanner storeName={store.name} onChoose={choose} />}
    </AnalyticsContext.Provider>
  )
}

export function useAnalytics() {
  return useContext(AnalyticsContext)
}

export function usePageViews(ready: boolean) {
  const { allowed } = useAnalytics()
  const { pathname } = useLocation()
  useEffect(() => {
    if (allowed && ready) track('page_view')
  }, [pathname, allowed, ready])
}

export function useTrack(type: FunnelEvent, when: boolean, key: string | undefined, productId?: string) {
  const { allowed } = useAnalytics()
  useEffect(() => {
    if (allowed && when) track(type, { productId })
  }, [allowed, when, key])
}

export function PrivacyChoicesButton({ className }: { className?: string }) {
  const { reopen } = useAnalytics()
  if (NOT_COUNTED) return null
  return (
    <button type="button" onClick={reopen} className={cn('text-muted-foreground hover:text-foreground py-1 text-sm underline-offset-4 hover:underline', className)}>
      Privacy choices
    </button>
  )
}

function ConsentBanner({ storeName, onChoose }: { storeName: string; onChoose: (choice: ConsentChoice) => void }) {
  return (
    <div
      role="region"
      aria-label="Privacy choices"
      className="bg-background fixed inset-x-0 bottom-0 z-50 border-t shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-sm sm:rounded-lg sm:border"
    >
      <div className="space-y-3 p-4">
        <p className="text-sm text-pretty">
          {storeName} would like to count visits with its own analytics, to learn which pages help shoppers. No ads, nothing shared with other
          sites, and you can change your mind under Privacy choices.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => onChoose('denied')}>
            Decline
          </Button>
          <Button className="flex-1" onClick={() => onChoose('granted')}>
            Allow
          </Button>
        </div>
      </div>
    </div>
  )
}
