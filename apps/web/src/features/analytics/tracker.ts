import { onCLS, onINP, onLCP, type Metric } from 'web-vitals'

export type ConsentChoice = 'granted' | 'denied'
export type FunnelEvent = 'page_view' | 'product_view' | 'add_to_cart' | 'checkout_started' | 'payment_submitted' | 'order_placed'

type StorefrontEvent = {
  type: FunnelEvent | 'web_vital'
  visitorId: string
  sessionId: string
  path: string
  device: 'mobile' | 'desktop'
  productId?: string
  metric?: string
  value?: number
  experimentId?: string
  variant?: string
}

const CONSENT_KEY = 'endofszn:analytics-consent'
const VISITOR_KEY = 'endofszn:visitor'
const SESSION_KEY = 'endofszn:session'
const CONSENT_DAYS = 365
const BATCH = 20
const RECORD = 'mutation RecordStorefrontEvents($events: [StorefrontEventInput!]!) { recordStorefrontEvents(events: $events) }'

export const NOT_COUNTED = new URLSearchParams(window.location.search).has('preview') || window.parent !== window

let channelToken = ''
let allowed = false
let experiment: { id: string; variant: string } | null = null
let vitalsStarted = false
let timer: ReturnType<typeof setTimeout> | undefined
let last = { key: '', at: 0 }
const queue: StorefrontEvent[] = []

export function storedConsent(): ConsentChoice | null {
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null') as { choice?: string; at?: number } | null
    if (!saved?.at || Date.now() - saved.at > CONSENT_DAYS * 86_400_000) return null
    return saved.choice === 'granted' || saved.choice === 'denied' ? saved.choice : null
  } catch {
    return null
  }
}

export function saveConsent(choice: ConsentChoice) {
  localStorage.setItem(CONSENT_KEY, JSON.stringify({ choice, at: Date.now() }))
}

export function visitorId(): string | null {
  return allowed ? localStorage.getItem(VISITOR_KEY) : null
}

export function configureAnalytics(token: string, isAllowed: boolean) {
  channelToken = token
  if (!isAllowed) {
    allowed = false
    queue.length = 0
    localStorage.removeItem(VISITOR_KEY)
    return
  }
  allowed = !NOT_COUNTED
  if (!allowed) return
  if (!localStorage.getItem(VISITOR_KEY)) localStorage.setItem(VISITOR_KEY, crypto.randomUUID())
  if (!sessionStorage.getItem(SESSION_KEY)) sessionStorage.setItem(SESSION_KEY, crypto.randomUUID())
  startVitals()
}

export function setExperiment(next: { id: string; variant: string } | null) {
  experiment = next
}

export function track(type: StorefrontEvent['type'], extra: { productId?: string; metric?: string; value?: number; path?: string } = {}) {
  const visitor = visitorId()
  const session = sessionStorage.getItem(SESSION_KEY)
  if (!visitor || !session) return
  const path = extra.path ?? window.location.pathname
  const key = `${type}:${path}:${extra.productId ?? ''}:${extra.metric ?? ''}`
  if (key === last.key && Date.now() - last.at < 1000) return
  last = { key, at: Date.now() }
  queue.push({
    type,
    visitorId: visitor,
    sessionId: session,
    path,
    device: window.matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop',
    ...(extra.productId ? { productId: extra.productId } : {}),
    ...(extra.metric ? { metric: extra.metric, value: extra.value } : {}),
    ...(experiment ? { experimentId: experiment.id, variant: experiment.variant } : {}),
  })
  clearTimeout(timer)
  if (queue.length >= BATCH) flush()
  else timer = setTimeout(flush, 2000)
}

export function flush() {
  clearTimeout(timer)
  while (queue.length && channelToken) {
    const events = queue.splice(0, BATCH)
    void fetch(`${window.location.origin}/shop-api`, {
      method: 'POST',
      keepalive: true,
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'vendure-token': channelToken },
      body: JSON.stringify({ query: RECORD, variables: { events } }),
    }).catch(() => undefined)
  }
}

function startVitals() {
  if (vitalsStarted) return
  vitalsStarted = true
  const landing = window.location.pathname
  const report = (metric: Metric) => track('web_vital', { metric: metric.name, value: metric.value, path: landing })
  onLCP(report)
  onINP(report)
  onCLS(report)
}

window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush()
})
window.addEventListener('pagehide', flush)
