import { QueryKey, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

const STALE_STREAM_MS = 35_000

export function useLiveEvents(
  service: string,
  { enabled, params, invalidates }: { enabled: boolean; params?: Record<string, string>; invalidates: Record<string, QueryKey[]> },
) {
  const queryClient = useQueryClient()
  const query = new URLSearchParams(params).toString()
  const invalidatesRef = useRef(invalidates)
  invalidatesRef.current = invalidates
  const eventTypes = Object.keys(invalidates).sort().join(',')

  useEffect(() => {
    if (!enabled) return
    let source: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let delay = 2_000
    let connectedBefore = false
    let stopped = false

    const refresh = (types: string[]) => {
      for (const type of types) {
        for (const queryKey of invalidatesRef.current[type] ?? []) {
          queryClient.invalidateQueries({ queryKey })
        }
      }
    }

    const reconnect = () => {
      clearTimeout(watchdog)
      source?.close()
      if (stopped) return
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 60_000)
    }

    const alive = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(reconnect, STALE_STREAM_MS)
    }

    const connect = () => {
      source = new EventSource(`/api/${service}/events${query ? `?${query}` : ''}`, { withCredentials: true })
      source.addEventListener('ready', () => {
        alive()
        delay = 2_000
        if (connectedBefore) refresh(eventTypes.split(','))
        connectedBefore = true
      })
      source.addEventListener('ping', alive)
      for (const type of eventTypes.split(',').filter(Boolean)) {
        source.addEventListener(type, () => {
          alive()
          refresh([type])
        })
      }
      source.onerror = () => {
        if (source?.readyState === EventSource.CLOSED) reconnect()
      }
    }

    connect()
    return () => {
      stopped = true
      clearTimeout(retry)
      clearTimeout(watchdog)
      source?.close()
    }
  }, [enabled, service, query, eventTypes, queryClient])
}
