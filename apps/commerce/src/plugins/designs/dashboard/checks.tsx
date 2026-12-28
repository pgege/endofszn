import { Badge } from '@vendure/dashboard';
import { CheckCircle2Icon, CircleAlertIcon, CircleDashedIcon, CircleHelpIcon } from 'lucide-react';
import { type CheckState, checkName, checkState } from './common';
import type { Check } from './operations';

const BADGES: Record<CheckState, { label: string; variant: 'success' | 'destructive' | 'warning' | 'outline' }> = {
    passed: { label: 'Checks passed', variant: 'success' },
    failed: { label: 'Checks failed', variant: 'destructive' },
    couldnt: { label: "Checks didn't run", variant: 'warning' },
    none: { label: 'Not checked yet', variant: 'outline' },
};

export function CheckBadge({ checks, labels }: { checks: Array<Pick<Check, 'status'>>; labels?: Partial<Record<CheckState, string>> }) {
    const state = checkState(checks);
    const badge = BADGES[state];
    return <Badge variant={badge.variant}>{labels?.[state] ?? badge.label}</Badge>;
}

function CheckIcon({ status }: { status: string }) {
    if (status === 'passed') return <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-green-600" />;
    if (status === 'failed') return <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />;
    if (status === 'couldnt') return <CircleHelpIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />;
    return <CircleDashedIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />;
}

/** Each check with its message; failures first. */
export function CheckList({ checks, empty = 'No checks have run yet.' }: { checks: Check[]; empty?: string }) {
    if (!checks.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
    const order = (check: Check) => (check.status === 'failed' ? 0 : check.status === 'couldnt' ? 1 : 2);
    return (
        <ul className="space-y-2">
            {[...checks]
                .sort((a, b) => order(a) - order(b))
                .map(check => (
                    <li key={check.name} className="flex items-start gap-2 text-sm">
                        <CheckIcon status={check.status} />
                        <div className="min-w-0">
                            <p className="font-medium">
                                {checkName(check.name)}
                                {check.status === 'couldnt' && <span className="font-normal text-muted-foreground"> · didn't run, try again</span>}
                                {check.status === 'failed' && !check.blocks && <span className="font-normal text-muted-foreground"> · a warning</span>}
                            </p>
                            {check.message && check.status !== 'passed' && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">{check.message}</pre>}
                            {check.message && check.status === 'passed' && <p className="text-xs text-muted-foreground">{check.message}</p>}
                        </div>
                    </li>
                ))}
        </ul>
    );
}

/** A plain-text list of what failed, for asking the assistant to fix it. */
export const failuresText = (checks: Check[]) =>
    checks
        .filter(check => check.status !== 'passed')
        .map(check => `- ${checkName(check.name)}${check.message ? `: ${check.message.split('\n').slice(0, 12).join('\n  ')}` : ''}`)
        .join('\n');
