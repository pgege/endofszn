import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Popover, PopoverContent, PopoverTrigger, toast, useChannel, useNavigate } from '@vendure/dashboard';
import { Bell, Settings2, X } from 'lucide-react';
import { useState } from 'react';
import { OPEN_CHAT_EVENT } from '../../assistant/dashboard/assistant-provider';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { archiveDocument, keys, markReadDocument, notificationsDocument, type NotificationItem } from './operations';

const DEFAULT_CHANNEL_CODE = '__default_channel__';

function when(value: string): string {
    const seconds = Math.round((Date.now() - Date.parse(value)) / 1000);
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
    if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
    return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** A dashboard link in a notification (`/dashboard/orders/42`, `/dashboard/?chat=…`) as a route and its search. */
function routeOf(link: string): { to: string; search: Record<string, string> } | null {
    let path: string;
    try {
        const url = new URL(link, window.location.origin);
        if (url.origin !== window.location.origin) return null;
        path = `${url.pathname}${url.search}`;
    } catch {
        return null;
    }
    const [pathname, query] = path.split('?');
    const to = pathname.startsWith('/dashboard') ? pathname.slice('/dashboard'.length) || '/' : pathname;
    return { to, search: Object.fromEntries(new URLSearchParams(query ?? '')) };
}

/**
 * The bell in the toolbar: the signed-in person's notifications in this store, newest first, kept current by the live
 * updates stream (the messaging service publishes to the person's own scope). Opening one marks it read and goes to it.
 */
export function NotificationsBell() {
    const { activeChannel } = useChannel();
    const store = activeChannel?.code && activeChannel.code !== DEFAULT_CHANNEL_CODE ? activeChannel.id : undefined;
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const { data, isError } = useQuery({
        queryKey: keys.notifications(store),
        queryFn: () => api.query(notificationsDocument, { options: { take: 15 } }),
        enabled: Boolean(store),
    });

    if (!store) return null;
    const unread = data?.unreadNotificationCount ?? 0;
    const items = data?.notifications.items ?? [];
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['endofszn', 'notifications'] });

    const markAll = async () => {
        try {
            await api.mutate(markReadDocument, { all: true });
            await refresh();
        } catch (err) {
            toast.error(errorMessage(err, "Your notifications couldn't be marked read"));
        }
    };

    const openItem = async (item: NotificationItem) => {
        if (!item.readAt) await api.mutate(markReadDocument, { ids: [item.id] }).catch(() => undefined);
        await refresh();
        if (!item.link) return;
        const route = routeOf(item.link);
        setOpen(false);
        if (!route) {
            window.open(item.link, '_blank', 'noopener');
            return;
        }
        const { chat, ...search } = route.search;
        // A chat link opens the chat in the assistant panel, wherever the person is.
        if (chat) window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: { id: chat } }));
        else void navigate({ to: route.to, search } as never);
    };

    const archive = async (item: NotificationItem) => {
        try {
            await api.mutate(archiveDocument, { ids: [item.id] });
            await refresh();
        } catch (err) {
            toast.error(errorMessage(err, "The notification couldn't be removed"));
        }
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={<Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} />}>
                <Bell />
                {unread > 0 && (
                    <span className="absolute right-1 top-1 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground" aria-hidden="true">
                        {unread > 99 ? '99+' : unread}
                    </span>
                )}
            </PopoverTrigger>
            <PopoverContent align="end" className="w-96 p-0">
                <div className="flex items-center justify-between border-b px-4 py-3">
                    <h2 className="text-sm font-semibold">Notifications</h2>
                    <div className="flex items-center gap-1">
                        {unread > 0 && (
                            <Button variant="ghost" size="sm" onClick={markAll}>
                                Mark all read
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Notification settings"
                            onClick={() => {
                                setOpen(false);
                                void navigate({ to: '/notifications' } as never);
                            }}
                        >
                            <Settings2 className="size-4" />
                        </Button>
                    </div>
                </div>
                <div className="max-h-[28rem] overflow-y-auto">
                    {isError && <p className="px-4 py-6 text-sm text-muted-foreground">Notifications are unavailable right now.</p>}
                    {!isError && !items.length && <p className="px-4 py-6 text-sm text-muted-foreground">You're all caught up. New orders, questions from the assistant and alerts you set up will show here.</p>}
                    <ul>
                        {items.map(item => (
                            <li key={item.id} className="group relative border-b last:border-b-0">
                                <button type="button" onClick={() => void openItem(item)} className="flex w-full gap-3 px-4 py-3 pr-10 text-left hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none">
                                    <span className={`mt-1.5 size-2 shrink-0 rounded-full ${item.readAt ? 'bg-transparent' : 'bg-primary'}`} aria-hidden="true" />
                                    <span className="min-w-0 flex-1">
                                        <span className={`block text-sm ${item.readAt ? '' : 'font-medium'}`}>{item.title}</span>
                                        {item.body && <span className="block truncate text-xs text-muted-foreground">{item.body}</span>}
                                        <span className="block text-xs text-muted-foreground">{when(item.createdAt)}</span>
                                    </span>
                                    {!item.readAt && <span className="sr-only">Unread</span>}
                                </button>
                                <Button variant="ghost" size="icon" className="absolute right-2 top-2 size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Remove: ${item.title}`} onClick={() => void archive(item)}>
                                    <X className="size-3.5" />
                                </Button>
                            </li>
                        ))}
                    </ul>
                </div>
            </PopoverContent>
        </Popover>
    );
}
