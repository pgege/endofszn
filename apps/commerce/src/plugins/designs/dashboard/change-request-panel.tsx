import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, Badge, Button, toast } from '@vendure/dashboard';
import { GitMergeIcon, WandSparklesIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { ChangedFiles } from './changed-files';
import { CheckBadge, CheckList, failuresText } from './checks';
import { blocking, formatDate, useDesignAction, useDraftInfo } from './common';
import { type ChangeRequest, closeDocument, type Design, designsKey, type MergeResult, reopenDocument, startMergeDocument } from './operations';
import { TimedProgress } from './progress';

/** How long a merge usually takes (the type check and production build): the bar fills towards it. */
const TYPICAL_MERGE_SECONDS = 70;

interface PanelProps {
    design: Design;
    cr: ChangeRequest;
    canEdit: boolean;
    onMerged: (version: number) => void;
    onOpenFile: (path: string) => void;
}

const STATUS: Record<string, { label: string; variant: 'success' | 'default' | 'outline' }> = {
    open: { label: 'Open', variant: 'success' },
    merged: { label: 'Merged', variant: 'default' },
    closed: { label: 'Closed', variant: 'outline' },
};

/** A change request beside its preview: checks, what it changes, and merging, closing or reopening it. */
export function ChangeRequestPanel({ design, cr, canEdit, onMerged, onOpenFile }: PanelProps) {
    const queryClient = useQueryClient();
    const { ask } = useAssistant();
    const [refused, setRefused] = useState<MergeResult | null>(null);
    const refresh = () => queryClient.invalidateQueries({ queryKey: designsKey });
    const args = { artifactId: design.id, number: cr.number };

    // In the background: the merge checks take longer than a request may wait.
    const merge = useDesignAction<MergeResult>();
    const startMerge = () => {
        setRefused(null);
        void merge.start(async () => (await api.mutate(startMergeDocument, { design: design.id, changeRequest: cr.number })).startDesignMerge.id);
    };
    useEffect(() => {
        const state = merge.state;
        if (state.status === 'done') {
            const result = state.result;
            void refresh();
            if (result.merged && result.version) {
                toast.success(`Merged as version ${result.version.number}. Nothing went live.`);
                onMerged(result.version.number);
            } else setRefused(result);
            merge.reset();
        } else if (state.status === 'failed') {
            toast.error(state.problem || "It couldn't be merged. Try again.");
            merge.reset();
        }
    }, [merge.state.status]);
    const close = useMutation({
        mutationFn: () => api.mutate(closeDocument, args),
        onSuccess: () => {
            void refresh();
            toast.success(`Draft ${cr.number} closed. Its work is kept, and it can be reopened.`);
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });
    const reopen = useMutation({
        mutationFn: () => api.mutate(reopenDocument, args),
        onSuccess: () => {
            void refresh();
            toast.success(`Draft ${cr.number} reopened`);
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });

    // A draft that started from an older version merges as exactly itself: say what it leaves out before merging.
    const draft = useDraftInfo(design.id).get(cr.number);
    const startedFrom = draft?.startedFrom ?? null;
    // A draft with no work yet (opened, nothing pushed) has nothing to merge: no Merge button until it has.
    const empty = draft?.changed === false;
    const latest = Math.max(0, ...design.versions.map(version => version.number));
    const leftOut = startedFrom === null ? [] : design.versions.filter(version => version.number > startedFrom).sort((a, b) => a.number - b.number);
    const stopping = blocking(cr.checks);
    const failed = cr.checks.some(check => check.status !== 'passed');
    const status = STATUS[cr.status] ?? STATUS.open;
    const busy = merge.running || close.isPending || reopen.isPending;

    return (
        <aside className="flex w-full flex-col overflow-auto border-l lg:w-96 lg:shrink-0">
            <div className="space-y-1 border-b p-4">
                <div className="flex items-center gap-2">
                    <Badge variant={status.variant}>{status.label}</Badge>
                    <span className="text-sm text-muted-foreground">Draft {cr.number}</span>
                </div>
                <h2 className="font-semibold">{cr.title}</h2>
                <p className="text-xs text-muted-foreground">
                    Opened by {cr.openedBy} · {formatDate(cr.createdAt)}
                    {cr.mergedVersion ? ` · became version ${cr.mergedVersion}` : ''}
                </p>
            </div>

            {canEdit && cr.status === 'open' && empty && (
                <section className="space-y-1 border-b p-4">
                    <p className="text-sm font-medium">Nothing changed yet</p>
                    <p className="text-xs text-muted-foreground">This draft has no work in it, so there's nothing to merge. It gets a Merge button once someone saves to it.</p>
                </section>
            )}

            {canEdit && cr.status === 'open' && !empty && (
                <section className="space-y-2 border-b p-4">
                    {leftOut.length > 0 && (
                        <p className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm dark:bg-amber-950">
                            <span className="font-medium">Version {latest + 1} will be exactly this draft.</span> It started from version {startedFrom}, so it won't include what{' '}
                            {leftOut.length === 1 ? `version ${leftOut[0].number}` : `versions ${leftOut[0].number} to ${leftOut[leftOut.length - 1].number}`} added ({leftOut.map(version => version.title).join(', ')}).{' '}
                            {leftOut.length === 1 ? 'It stays' : 'They stay'} in the history.
                        </p>
                    )}
                    <Button className="w-full" disabled={busy} onClick={startMerge}>
                        <GitMergeIcon /> {merge.running ? 'Merging and checking…' : 'Merge into a new version'}
                    </Button>
                    {merge.running && <TimedProgress typicalSeconds={TYPICAL_MERGE_SECONDS} label="Merging and checking" className="overflow-hidden rounded-full" showTime />}
                    <p className="text-xs text-muted-foreground">
                        {stopping.length ? `${stopping.length} check${stopping.length === 1 ? '' : 's'} would stop the merge. ` : ''}Merging makes the next version. Nothing goes live until you publish it.
                    </p>
                    {refused && <MergeRefusal result={refused} />}
                </section>
            )}

            <section className="space-y-3 border-b p-4">
                <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Checks</h3>
                    <CheckBadge checks={cr.checks} />
                </div>
                <CheckList checks={cr.checks} empty="Checks run on every save. None have finished yet." />
                {canEdit && failed && cr.status === 'open' && (
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                            ask(`Fix the failing checks on change request ${cr.number} ("${cr.title}") of the design "${design.name}" (id ${design.id}), saving to that change request:\n${failuresText(cr.checks)}`)
                        }
                    >
                        <WandSparklesIcon /> Ask the assistant to fix
                    </Button>
                )}
            </section>

            <section className="space-y-2 p-4">
                <h3 className="text-sm font-semibold">Files changed</h3>
                <ChangedFiles designId={design.id} from={startedFrom ? `v${startedFrom}` : 'main'} to={`cr/${cr.number}`} onOpen={canEdit ? onOpenFile : undefined} />
            </section>

            {canEdit && cr.status !== 'merged' && (
                <div className="mt-auto border-t p-4">
                    {cr.status === 'open' ? (
                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => close.mutate()}>
                            Close without merging
                        </Button>
                    ) : (
                        <Button variant="outline" size="sm" disabled={busy} onClick={() => reopen.mutate()}>
                            Reopen
                        </Button>
                    )}
                </div>
            )}
        </aside>
    );
}

function MergeRefusal({ result }: { result: MergeResult }) {
    return (
        <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
            {result.reason === 'conflict' ? (
                <>
                    <p className="font-medium">It changes the same lines as the latest version, so it can't merge yet.</p>
                    <ul className="list-inside list-disc font-mono text-xs">
                        {result.conflicts.map(path => (
                            <li key={path}>{path}</li>
                        ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">Edit these files in the draft to match, or ask the assistant to bring it up to date.</p>
                </>
            ) : result.reason === 'checks' ? (
                <>
                    <p className="font-medium">Checks stopped the merge.</p>
                    <CheckList checks={result.checks.filter(check => check.status !== 'passed')} />
                </>
            ) : result.reason === 'empty' ? (
                <p className="font-medium">It doesn't change anything, so there's nothing to merge.</p>
            ) : (
                <p className="font-medium">It didn't merge{result.reason ? ` (${result.reason})` : ''}.</p>
            )}
        </div>
    );
}
