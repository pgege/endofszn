import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'

type ThreadRecord = { id: string; archived?: boolean; updatedAt: string }

function newThreadId(owner: string) {
  return `${owner}:${crypto.randomUUID()}`
}

export function useChatThread(store: string, customerId: string) {
  const owner = `${store}:${customerId}`
  const [started, setStarted] = useState<string>()
  const [fallback] = useState(() => newThreadId(owner))
  useEffect(() => {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('endofszn.chat.')) window.localStorage.removeItem(key)
    }
  }, [])
  const { data: latest } = useQuery({
    queryKey: ['chat-threads', owner],
    queryFn: async () => {
      const res = await fetch('/api/copilotkit/threads?agentId=shopper', { credentials: 'include' })
      if (!res.ok) return null
      const body = (await res.json()) as { threads?: ThreadRecord[] }
      return (
        (body.threads ?? [])
          .filter(thread => thread.id.startsWith(`${owner}:`) && !thread.archived)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? null
      )
    },
    staleTime: Infinity,
  })

  const startNewThread = useCallback(() => setStarted(newThreadId(owner)), [owner])

  return { threadId: started ?? latest ?? fallback, startNewThread }
}
