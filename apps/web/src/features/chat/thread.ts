import { useCallback, useState } from 'react'

function newThreadId(owner: string) {
  return `${owner}:${crypto.randomUUID()}`
}

export function useChatThread(store: string, customerId: string) {
  const owner = `${store}:${customerId}`
  const key = `endofszn.chat.${owner}`
  const [threadId, setThreadId] = useState(() => {
    const saved = localStorage.getItem(key)
    if (saved?.startsWith(`${owner}:`)) return saved
    const created = newThreadId(owner)
    localStorage.setItem(key, created)
    return created
  })

  const startNewThread = useCallback(() => {
    const created = newThreadId(owner)
    localStorage.setItem(key, created)
    setThreadId(created)
  }, [key, owner])

  return { threadId, startNewThread }
}
