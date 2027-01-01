import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, Badge, Button, toast } from '@vendure/dashboard';
import { CodeIcon, GitMergeIcon, SparklesIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { ChangedFiles } from './changed-files';
import { CheckList } from './checks';
import { type DraftInfo, formatDate, useDesignAction } from './common';
import { type ChangeRequest, closeDocument, type Design, type DesignVersion, designsKey, type MergeResult, reopenDocument, startMergeDocument } from './operations';
import { TimedProgress } from './progress';

/** How long a merge usually takes (the type check and production build): the bar fills towards it. */
const TYPICAL_MERGE_SECONDS = 70;

/** Merging, closing and reopening a draft, shared by the page's main button and the draft's details. */
export interface DraftActions {
    merge: () => void;
    merging: boolean;
    /** Why the last merge didn't happen, until the next try. */
    refused: MergeResult | null;
    close: () => void;
    reopen: () => void;
    busy: boolean;
    /** No work yet (opened, nothing saved): nothing to merge. */
    empty: boolean;
    /** Versions saved since the draft started, which merging it leaves out: worth reading before merging. */
    leftOut: DesignVersion[];
    startedFrom: number | null;
}

export function useDraftActions(design: Design, cr: ChangeRequest | undefined, draft: DraftInfo | undefined, onMerged: (version: number) => void): DraftActions {
    const queryClient = useQueryClient();
    const [refused, setRefused] = useState<MergeResult | null>(null);
    const refresh = () => queryClient.invalidateQueries({ queryKey: designsKey });
    const args = { artifactId: design.id, number: cr?.number ?? 0 };

    // In the background: the merge checks take longer than a request may wait.
    const merge = useDesignAction<MergeResult>();
    useEffect(() => {
        const state = merge.state;
        if (state.status === 'done') {
            void refresh();
            if (state.result.merged && state.result.version) {
                toast.success(`Merged as version ${state.result.version.number}. Nothing went live.`);
                onMerged(state.result.version.number);
            } else setRefused(state.result);
            merge.reset();
        } else if (state.status === 'failed') {
            toast.error(state.problem || "It couldn't be merged. Try again.");
            merge.reset();
        }
    }, [merge.state.status]);
    useEffect(() => setRefused(null), [cr?.number]);

    const close = useMutation({
        mutationFn: () => api.mutate(closeDocument, args),
        onSuccess: () => {
            void refresh();
            toast.success(`Draft ${args.number} closed. Its work is kept, and it can be reopened.`);
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });
    const reopen = useMutation({
        mutationFn: () => api.mutate(reopenDocument, args),
        onSuccess: () => {
            void refresh();
            toast.success(`Draft ${args.number} reopened`);
        },
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });

    const startedFrom = draft?.startedFrom ?? null;
    return {
        merge: () => {
            if (!cr) return;
            setRefused(null);
            void merge.start(async () => (await api.mutate(startMergeDocument, { design: design.id, changeRequest: cr.number })).startDesignMerge.id);
        },
        merging: merge.running,
        refused,
        close: () => close.mutate(),
        reopen: () => reopen.mutate(),
        busy: merge.running || close.isPending || reopen.isPending,
        empty: draft?.changed === false,
        leftOut: startedFrom === null ? [] : design.versions.filter(version => version.number > startedFrom).sort((a, b) => a.number - b.number),
        startedFrom,
    };
}

const STATUS: Record<string, { label: string; variant: 'success' | 'default' | 'outline' }> = {
    open: { label: 'Open', variant: 'success' },
    merged: { label: 'Merged', variant: 'default' },
    closed: { label: 'Closed', variant: 'outline' },
};

interface DraftDetailsProps {
    design: Design;
    cr: ChangeRequest;
    actions: DraftActions;
    canEdit: boolean;
    onOpenFile: (path: string) => void;
    onEditCode: () => void;
}

/** The Draft tab: what the draft is, merging it (with what it leaves out and why a merge didn't happen), its files. */
export function DraftDetails({ design, cr, actions, canEdit, onOpenFile, onEditCode }: DraftDetailsProps) {
    const assistant = useAssistant();
    const status = STATUS[cr.status] ?? STATUS.open;
    const open = canEdit && cr.status === 'open';
    const latest = Math.max(0, ...design.versions.map(version => version.number));
    const { leftOut } = actions;

    return (
        <div className="space-y-4">
            <div className="space-y-1">
                <div className="flex items-center gap-2">
                    <Badge variant={status.variant}>{status.label}</Badge>
                    <span className="text-sm text-muted-foreground">Draft {cr.number}</span>
                </div>
                <h3 className="font-semibold">{cr.title}</h3>
                <p className="text-xs text-muted-foreground">
                    Opened by {cr.openedBy} · {formatDate(cr.createdAt)}
                    {cr.mergedVersion ? ` · became version ${cr.mergedVersion}` : ''}
                </p>
            </div>

            {open && actions.empty && (
                <div className="space-y-2 rounded-md border border-dashed p-3">
                    <p className="text-sm font-medium">Nothing changed yet</p>
                    <p className="text-xs text-muted-foreground">Make a change and it's saved to this draft. The preview and the checks follow each save.</p>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={onEditCode}>
                            <CodeIcon /> Edit the code
                        </Button>
                        {assistant.available && (
                            <Button size="sm" variant="outline" onClick={() => assistant.ask(`Let's work on draft ${cr.number} ("${cr.title}") of the design "${design.name}" (id ${design.id}).`)}>
                                <SparklesIcon /> Ask the assistant
                            </Button>
                        )}
                    </div>
                </div>
            )}

            {open && !actions.empty && (
                <div className="space-y-2">
                    {leftOut.length > 0 && (
                        <p className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm dark:bg-amber-950">
                            <span className="font-medium">Version {latest + 1} will be exactly this draft.</span> It started from version {actions.startedFrom}, so it won't include what{' '}
                            {leftOut.length === 1 ? `version ${leftOut[0].number}` : `versions ${leftOut[0].number} to ${leftOut[leftOut.length - 1].number}`} added ({leftOut.map(version => version.title).join(', ')}).{' '}
                            {leftOut.length === 1 ? 'It stays' : 'They stay'} in the history.
                        </p>
                    )}
                    <Button className="w-full" disabled={actions.busy} onClick={actions.merge}>
                        <GitMergeIcon /> {actions.merging ? 'Merging and checking…' : 'Merge into a new version'}
                    </Button>
                    {actions.merging && <TimedProgress typicalSeconds={TYPICAL_MERGE_SECONDS} label="Merging and checking" className="overflow-hidden rounded-full" showTime />}
                    <p className="text-xs text-muted-foreground">Merging makes the next version. Nothing goes live until you publish it.</p>
                    {actions.refused && <MergeRefusal result={actions.refused} />}
                </div>
            )}

            <div className="space-y-2">
                <h4 className="text-sm font-semibold">Files changed</h4>
                <ChangedFiles designId={design.id} from={actions.startedFrom ? `v${actions.startedFrom}` : 'main'} to={`cr/${cr.number}`} onOpen={canEdit ? onOpenFile : undefined} />
            </div>

            {canEdit && cr.status !== 'merged' && (
                <div className="border-t pt-3">
                    {cr.status === 'open' ? (
                        <Button variant="ghost" size="sm" disabled={actions.busy} onClick={actions.close}>
                            Close without merging
                        </Button>
                    ) : (
                        <Button variant="outline" size="sm" disabled={actions.busy} onClick={actions.reopen}>
                            Reopen
                        </Button>
                    )}
                </div>
            )}
        </div>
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
