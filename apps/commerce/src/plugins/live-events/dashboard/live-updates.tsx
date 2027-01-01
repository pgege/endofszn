import { useQueryClient } from '@tanstack/react-query';
import { toast, useAuth, useChannel } from '@vendure/dashboard';
import { ReactNode, useEffect, useRef } from 'react';

const STALE_STREAM_MS = 35_000;
const DEFAULT_CHANNEL_CODE = '__default_channel__';

interface Actor {
    kind: 'person' | 'assistant' | 'shopper' | 'system';
    user_id?: string;
    name?: string;
}

interface LiveEvent {
    actor?: Actor;
    title?: string;
    change?: string;
    changes?: string[];
    order_code?: string;
    to?: string;
}

const AFFECTS: Record<string, RegExp> = {
    'catalog.updated': /product|variant|collection|facet|stock|search|asset/i,
    'order.updated': /order|fulfil|payment|refund/i,
    'customer.updated': /customer/i,
    'store.updated': /storeProfile|channel|activeChannel/i,
    'team.updated': /storeTeam|administrator/i,
    // The designs pages refresh their own queries on it (designs/dashboard/common.ts); this only shows the toast.
    'design.updated': /^$/,
    // The signed-in person's own notifications (the bell), published by the messaging service.
    'notification.created': /notifications/i,
    'notification.read': /notifications/i,
    // The assistant chat's own: a background task started or ended (the status line), and a turn the assistant began
    // by itself (the open chat attaches to it). Only the chat's person gets them.
    'assistant.task': /^$/,
    'assistant.turn': /^$/,
};

const DESIGN_CHANGES: Record<string, string> = {
    created: 'Design created',
    duplicated: 'Design copied',
    renamed: 'Design renamed',
    'change-request-opened': 'Change request opened',
    'change-request-closed': 'Change request closed',
    'change-request-reopened': 'Change request reopened',
    saved: 'Design edits saved',
    pushed: 'Work pushed to a change request',
    merged: 'New design version',
    published: 'New design is live',
};

function describe(type: string, event: LiveEvent): string {
    if (type === 'catalog.updated') {
        if (event.changes?.includes('price')) return 'Prices updated';
        if (event.changes?.includes('stock')) return 'Stock updated';
        return 'Catalog updated';
    }
    if (type === 'order.updated') return `Order #${event.order_code ?? ''} is now ${event.to ?? 'updated'}`;
    if (type === 'customer.updated') return 'A customer was updated';
    if (type === 'store.updated') return 'Store details updated';
    if (type === 'design.updated') return DESIGN_CHANGES[event.change ?? ''] ?? 'Design updated';
    return 'Team updated';
}

export function LiveUpdates({ children }: { children: ReactNode }) {
    const queryClient = useQueryClient();
    const { status, user } = useAuth();
    const { activeChannel } = useChannel();
    const me = user?.user?.id;
    const meRef = useRef(me);
    meRef.current = me;
    const token = activeChannel?.code !== DEFAULT_CHANNEL_CODE ? activeChannel?.token : undefined;

    useEffect(() => {
        if (status !== 'authenticated' || !token) return;
        let source: EventSource | null = null;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let watchdog: ReturnType<typeof setTimeout> | undefined;
        let delay = 2_000;
        let connectedBefore = false;
        let stopped = false;

        const refresh = (pattern?: RegExp) =>
            queryClient.invalidateQueries(pattern ? { predicate: query => pattern.test(query.queryHash) } : undefined);

        const reconnect = () => {
            clearTimeout(watchdog);
            source?.close();
            if (stopped) return;
            retry = setTimeout(connect, delay);
            delay = Math.min(delay * 2, 60_000);
        };

        const alive = () => {
            clearTimeout(watchdog);
            watchdog = setTimeout(reconnect, STALE_STREAM_MS);
        };

        const connect = () => {
            source = new EventSource(`/api/commerce/events/admin?vendure-token=${encodeURIComponent(token)}`, { withCredentials: true });
            source.addEventListener('ready', () => {
                alive();
                delay = 2_000;
                if (connectedBefore) void refresh();
                connectedBefore = true;
            });
            source.addEventListener('ping', alive);
            for (const [type, pattern] of Object.entries(AFFECTS)) {
                source.addEventListener(type, message => {
                    alive();
                    void refresh(pattern);
                    let event: LiveEvent = {};
                    try {
                        event = (JSON.parse((message as MessageEvent<string>).data) as { data?: LiveEvent }).data ?? {};
                    } catch {
                        return;
                    }
                    window.dispatchEvent(new CustomEvent('endofszn:live', { detail: { type, data: event } }));
                    if (type === 'notification.created') {
                        if (event.title) toast(event.title);
                        return;
                    }
                    if (type === 'notification.read' || type.startsWith('assistant.')) return;
                    // A background design action finishing tells its own page; the merge or publish it made has its own event.
                    if (type === 'design.updated' && event.change === 'action') return;
                    const actor = event.actor;
                    if (actor?.kind === 'assistant') {
                        toast(`${describe(type, event)} by the assistant${actor.name ? ` for ${actor.name}` : ''}`);
                    } else if (actor?.kind === 'person' && actor.user_id && actor.user_id !== String(meRef.current)) {
                        toast(`${describe(type, event)} by ${actor.name ?? 'a teammate'}`);
                    }
                });
            }
            source.onerror = () => {
                if (source?.readyState === EventSource.CLOSED) reconnect();
            };
        };

        connect();
        return () => {
            stopped = true;
            clearTimeout(retry);
            clearTimeout(watchdog);
            source?.close();
        };
    }, [status, token, queryClient]);

    return <>{children}</>;
}
