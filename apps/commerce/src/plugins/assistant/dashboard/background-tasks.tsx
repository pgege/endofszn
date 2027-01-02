import { type EventRowContext, type KabooEvent, KabooEventNote, KabooEventRow, KabooTaskRow, useKabooReattach } from '@pgege/kaboo-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, Popover, PopoverContent, PopoverTrigger } from '@vendure/dashboard';
import { useEffect, useState } from 'react';

/** A background task running in the chat's computer, as the status line shows it. */
interface RunningTask {
    number: number;
    kind: string;
    label: string;
    startedAt: string;
}

const ASSISTANT_TASKS = /* GraphQL */ `
    query EndofsznAssistantTasks($conversation: String!) {
        assistantTasks(conversation: $conversation) { number kind label startedAt }
    }
`;

const STOP_ASSISTANT_TASKS = /* GraphQL */ `
    mutation EndofsznStopAssistantTasks($conversation: String!) {
        stopAssistantTasks(conversation: $conversation)
    }
`;

const tasksKey = (conversation: string) => ['endofszn', 'assistant', 'tasks', conversation];

type LiveDetail = { type: string; data: { conversation?: string; run_id?: string; task?: RunningTask & { status: string } } };

/**
 * The chat's running background tasks: read once when the chat opens, then kept by the live stream (a task started or
 * ended), so a reload shows them again and nothing polls.
 */
function useRunningTasks(conversation: string): RunningTask[] {
    const queryClient = useQueryClient();
    const { data } = useQuery({
        queryKey: tasksKey(conversation),
        queryFn: async () => (await api.query<{ assistantTasks: RunningTask[] }, { conversation: string }>(ASSISTANT_TASKS, { conversation })).assistantTasks,
        staleTime: Infinity,
    });
    useEffect(() => {
        const onLive = (event: Event) => {
            const { type, data: live } = (event as CustomEvent<LiveDetail>).detail;
            if (type !== 'assistant.task' || live.conversation !== conversation || !live.task) return;
            const task = live.task;
            queryClient.setQueryData<RunningTask[]>(tasksKey(conversation), current => {
                const others = (current ?? []).filter(item => item.number !== task.number);
                return task.status === 'running' ? [...others, { number: task.number, kind: task.kind, label: task.label, startedAt: task.startedAt }].sort((a, b) => a.number - b.number) : others;
            });
        };
        window.addEventListener('endofszn:live', onLive);
        return () => window.removeEventListener('endofszn:live', onLive);
    }, [conversation, queryClient]);
    return data ?? [];
}

/**
 * The line above the message input saying what's running in the background of the chat's computer, and nothing else:
 * monitors, not the assistant (its own state shows in the conversation). Opens the list of running tasks.
 */
export function TasksLine({ conversation }: { conversation: string }) {
    const tasks = useRunningTasks(conversation);
    const [open, setOpen] = useState(false);
    const queryClient = useQueryClient();
    // Stop all: every task ends and none of their results starts a turn; the live stream then empties the list.
    const stopAll = useMutation({
        mutationFn: async () => (await api.mutate<{ stopAssistantTasks: number[] }, { conversation: string }>(STOP_ASSISTANT_TASKS, { conversation })).stopAssistantTasks,
        onSuccess: () => queryClient.setQueryData<RunningTask[]>(tasksKey(conversation), []),
    });
    if (!tasks.length) return null;
    const summary = tasks.length === 1 ? tasks[0].label : `${tasks.length} tasks running · ${tasks.map(task => task.label).join(', ')}`;
    const stopButton = (
        <button type="button" className="shrink-0 text-muted-foreground hover:underline disabled:opacity-50" disabled={stopAll.isPending} onClick={() => stopAll.mutate()}>
            {stopAll.isPending ? 'Stopping…' : tasks.length === 1 ? 'Stop' : 'Stop all'}
        </button>
    );
    return (
        <div className="border-t px-3 py-1.5 text-xs" role="status" aria-live="polite">
            {stopAll.isError && <p className="text-destructive">Couldn't stop them: {stopAll.error instanceof Error ? stopAll.error.message : String(stopAll.error)}</p>}
            {open ? (
                <div className="flex flex-col gap-1.5 py-1">
                    <div className="flex items-center justify-between gap-3">
                        <span className="font-medium">{tasks.length === 1 ? '1 task running' : `${tasks.length} tasks running`}</span>
                        <span className="flex gap-3">
                            {stopButton}
                            <button type="button" className="text-muted-foreground hover:underline" onClick={() => setOpen(false)}>
                                Hide
                            </button>
                        </span>
                    </div>
                    {tasks.map(task => (
                        <KabooTaskRow key={task.number} label={`${task.label} · task ${task.number}`} startedAt={task.startedAt} />
                    ))}
                </div>
            ) : (
                <div className="flex min-w-0 items-center gap-2">
                    <KabooTaskRow label={summary} startedAt={tasks.length === 1 ? tasks[0].startedAt : undefined} />
                    {tasks.length > 1 ? (
                        <button type="button" className="shrink-0 text-muted-foreground hover:underline" onClick={() => setOpen(true)}>
                            Show all
                        </button>
                    ) : (
                        stopButton
                    )}
                </div>
            )}
        </div>
    );
}

/** A result's details: what the assistant was told (the checks, the failing output, the preview's address). */
function Details({ events }: { events: KabooEvent[] }) {
    return (
        <Popover>
            <PopoverTrigger render={<Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" />}>Details</PopoverTrigger>
            <PopoverContent align="start" className="w-[28rem] max-w-[90vw] space-y-3 p-3">
                {events.map(event => (
                    <div key={event.id} className="space-y-1">
                        <p className="text-sm font-medium">{event.title}</p>
                        {event.body && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{event.body}</pre>}
                    </div>
                ))}
            </PopoverContent>
        </Popover>
    );
}

/**
 * Background results in the conversation: the quiet row a turn the assistant started by itself opens with (one line per
 * result, each with Details), and the note under a message of the person's that took waiting results with it.
 */
export function EventResults({ events, withMessage }: EventRowContext) {
    if (withMessage) return <KabooEventNote events={events} action={<Details events={events} />} />;
    return <KabooEventRow events={events} action={event => <Details events={[event]} />} />;
}

/**
 * When the assistant starts a turn by itself (a result arrived) while the chat is open and idle, the chat attaches to it
 * and shows it live; otherwise it would only appear on the next reload.
 */
export function ReattachOnTurn({ conversation }: { conversation: string }) {
    const reattach = useKabooReattach('merchant');
    useEffect(() => {
        const onLive = (event: Event) => {
            const { type, data } = (event as CustomEvent<LiveDetail>).detail;
            if (type === 'assistant.turn' && data.conversation === conversation) void reattach();
        };
        window.addEventListener('endofszn:live', onLive);
        return () => window.removeEventListener('endofszn:live', onLive);
    }, [conversation, reattach]);
    return null;
}
