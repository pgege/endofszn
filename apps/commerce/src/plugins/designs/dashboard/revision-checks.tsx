import { useQueryClient } from '@tanstack/react-query';
import { api, Button, toast } from '@vendure/dashboard';
import { CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, CircleHelpIcon, LoaderCircleIcon, RefreshCwIcon, ShieldCheckIcon, WandSparklesIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { CheckList, failuresText } from './checks';
import { type CheckState, checkState, type DraftInfo, plural, type Revision, revisionRef, useDesignAction } from './common';
import { type ChangeRequest, type Check, type Design, designsKey, startChecksDocument, startDraftChecksDocument } from './operations';
import { TimedProgress } from './progress';
import { Tip } from './tip';

export type ChecksStatus = CheckState | 'running';

/** The checks of what the page shows: a draft's (on its latest save) or a version's (before going live). */
export interface RevisionChecks {
    kind: 'draft' | 'version';
    checks: Check[];
    status: ChecksStatus;
    /** Whether this person can run them now (a version's again is for owners; a draft needs a save to check). */
    canRun: boolean;
    run: () => void;
}

/** How long each kind usually takes: the progress bar fills towards it. */
const TYPICAL_SECONDS = { draft: 80, version: 60 } as const;

/**
 * A revision's checks, and running them from the page. A draft's run on every save (and a push's run shows here as
 * checking, from the draft's info); running them again keeps results the same files already got. A version's are the
 * checks before going live: running them stores the result, which Publish then uses.
 */
export function useRevisionChecks(design: Design, selected: Revision, cr: ChangeRequest | undefined, draft: DraftInfo | undefined, canEdit: boolean): RevisionChecks {
    const queryClient = useQueryClient();
    const action = useDesignAction<Check[]>();
    const ref = revisionRef(selected);
    useEffect(() => action.reset(), [ref]);
    useEffect(() => {
        const state = action.state;
        // The design, asked again, carries what they found; until it has, the run still shows.
        if (state.status === 'done') void queryClient.invalidateQueries({ queryKey: designsKey }).then(action.reset);
        if (state.status === 'failed') {
            toast.error(state.problem || "The checks couldn't run. Try again.");
            action.reset();
        }
    }, [action.state.status]);

    if (selected.kind === 'cr') {
        const checks = cr?.checks ?? [];
        return {
            kind: 'draft',
            checks,
            status: action.running || draft?.checking ? 'running' : checkState(checks),
            canRun: cr?.status === 'open' && draft?.changed !== false,
            run: () => void action.start(async () => (await api.mutate(startDraftChecksDocument, { design: design.id, changeRequest: selected.number })).startDraftChecks.id),
        };
    }
    const checks = design.versions.find(version => version.number === selected.number)?.checks ?? [];
    return {
        kind: 'version',
        checks,
        status: action.running ? 'running' : checkState(checks),
        canRun: checks.length === 0 || canEdit,
        run: () => void action.start(async () => (await api.mutate(startChecksDocument, { design: design.id, version: selected.number, again: checks.length > 0 })).startDesignChecks.id),
    };
}

const LOOK: Record<ChecksStatus, { icon: typeof CircleCheckIcon; className: string }> = {
    running: { icon: LoaderCircleIcon, className: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200' },
    passed: { icon: CircleCheckIcon, className: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200' },
    failed: { icon: CircleAlertIcon, className: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200' },
    couldnt: { icon: CircleHelpIcon, className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' },
    none: { icon: CircleDashedIcon, className: 'bg-muted text-muted-foreground' },
};

const failedCount = (checks: Check[]) => checks.filter(check => check.status === 'failed').length;

/** How the checks went, for the Checks button. */
export function checksLabel({ status, checks }: Pick<RevisionChecks, 'status' | 'checks'>): string {
    if (status === 'running') return 'Checking…';
    if (status === 'passed') return 'Checks passed';
    if (status === 'couldnt') return "Checks didn't run";
    if (status === 'none') return 'Not checked';
    return `${plural(failedCount(checks), 'check')} failed`;
}

/** The same, in a word or two beside the Checks tab; nothing before they've run. */
export function checksTabLabel({ status, checks }: Pick<RevisionChecks, 'status' | 'checks'>): string | null {
    if (status === 'running') return 'checking';
    if (status === 'passed') return 'passed';
    if (status === 'couldnt') return "didn't run";
    if (status === 'none') return null;
    return `${failedCount(checks)} failed`;
}

/** The checks at a glance, coloured by how they went; opens them. `short` says it in a word where space is tight. */
export function ChecksButton({ checks, onClick, expanded, short, className }: { checks: RevisionChecks; onClick: () => void; expanded: boolean; short?: boolean; className?: string }) {
    const { icon: Icon, className: look } = LOOK[checks.status];
    const label = checksLabel(checks);
    const word = checksTabLabel(checks);
    return (
        <Tip label={`${label}. ${expanded ? 'Hide' : 'Show'} the checks: ${checks.kind === 'draft' ? 'the type check and build of the latest save' : 'what publishing this version checks'}.`}>
            <button
                type="button"
                onClick={onClick}
                aria-expanded={expanded}
                aria-label={label}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium whitespace-nowrap transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${look} ${className ?? ''}`}
            >
                <Icon className={`size-4 ${checks.status === 'running' ? 'animate-spin' : ''}`} aria-hidden />
                {short ? (word ? word.charAt(0).toUpperCase() + word.slice(1) : 'Checks') : label}
            </button>
        </Tip>
    );
}

/** The Checks tab: what runs, how it went and why, with running them again and asking the assistant to fix them. */
export function ChecksDetails({ design, selected, checks, draft, canEdit }: { design: Design; selected: Revision; checks: RevisionChecks; draft: DraftInfo | undefined; canEdit: boolean }) {
    const assistant = useAssistant();
    const isDraft = checks.kind === 'draft';
    const failed = checks.checks.some(check => check.status !== 'passed');
    const empty = isDraft
        ? draft?.changed === false
            ? 'Nothing to check yet: they run once the draft has a save.'
            : "They haven't finished for the latest save yet."
        : 'Not checked yet. Run them any time: publishing uses the result.';
    const fix = isDraft
        ? `Fix the failing checks on change request ${selected.number} of the design "${design.name}" (id ${design.id}), saving to that change request:\n${failuresText(checks.checks)}`
        : `Version ${selected.number} of the design "${design.name}" (id ${design.id}) fails its checks before going live. Fix them in a new change request from that version:\n${failuresText(checks.checks)}`;

    return (
        <div className="space-y-3">
            <div className="space-y-1">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <ShieldCheckIcon className="size-4 text-muted-foreground" aria-hidden />
                    {isDraft ? "This draft's checks" : 'Checks before going live'}
                </h3>
                <p className="text-xs text-muted-foreground">
                    {isDraft
                        ? 'The type check, the production build and the preview, run on every save.'
                        : 'Every page on phone and desktop, the shopper journey, accessibility and the security scan. Publishing uses this result.'}
                </p>
            </div>
            {checks.status === 'running' ? (
                <div className="space-y-2 rounded-md border p-3">
                    <p className="flex items-center gap-2 text-sm">
                        <LoaderCircleIcon className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
                        Checking. You can hide this and keep working.
                    </p>
                    <TimedProgress typicalSeconds={TYPICAL_SECONDS[checks.kind]} label="Checking" className="overflow-hidden rounded-full" showTime />
                </div>
            ) : (
                <CheckList checks={checks.checks} empty={empty} />
            )}
            {checks.status !== 'running' && (
                <div className="flex flex-wrap gap-2">
                    {checks.canRun && (
                        <Button size="sm" variant="outline" onClick={checks.run}>
                            {checks.checks.length ? <RefreshCwIcon /> : <ShieldCheckIcon />} {checks.checks.length ? 'Check again' : 'Run checks'}
                        </Button>
                    )}
                    {canEdit && failed && assistant.available && (
                        <Button size="sm" variant="outline" onClick={() => assistant.ask(fix)}>
                            <WandSparklesIcon /> Ask the assistant to fix
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}
