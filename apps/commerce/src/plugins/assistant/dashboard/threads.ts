import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

export const MERCHANT_RUNTIME_URL = '/api/copilotkit-merchant';

export interface AssistantThread {
    id: string;
    name: string | null;
    archived?: boolean;
    updatedAt: string;
}

function newThreadId(owner: string) {
    return `${owner}:${crypto.randomUUID()}`;
}

export function threadLabel(thread: AssistantThread): string {
    return thread.name?.trim() || `Conversation from ${new Date(thread.updatedAt).toLocaleString()}`;
}

export function useAssistantThreads(owner: string | undefined, channelToken: string | undefined) {
    const [chosen, setChosen] = useState<{ owner: string; id: string }>();
    const [fallback] = useState(() => new Map<string, string>());
    const { data, isFetched, refetch } = useQuery({
        queryKey: ['endofszn', 'assistantThreads', owner],
        enabled: !!owner && !!channelToken,
        queryFn: async () => {
            const res = await fetch(`${MERCHANT_RUNTIME_URL}/threads?agentId=merchant`, { headers: { 'vendure-token': channelToken ?? '' } });
            if (!res.ok) return [];
            const body = (await res.json()) as { threads?: AssistantThread[] };
            return (body.threads ?? [])
                .filter(thread => thread.id.startsWith(`${owner}:`) && !thread.archived)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        },
        staleTime: 30_000,
    });

    const threads = data ?? [];
    let threadId: string | undefined;
    if (owner) {
        if (chosen?.owner === owner) {
            threadId = chosen.id;
        } else if (threads[0]) {
            threadId = threads[0].id;
        } else {
            if (!fallback.has(owner)) fallback.set(owner, newThreadId(owner));
            threadId = fallback.get(owner);
        }
    }

    const select = useCallback((id: string) => owner && setChosen({ owner, id }), [owner]);
    const startNew = useCallback(() => owner && setChosen({ owner, id: newThreadId(owner) }), [owner]);

    return { threadId, threads, ready: isFetched, select, startNew, refetch };
}
