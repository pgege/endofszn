import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Badge, Button, toast } from '@vendure/dashboard';
import { CheckCircle2Icon, CircleAlertIcon, CircleDashedIcon, WandSparklesIcon } from 'lucide-react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { checkDocument, runCheckDocument } from './operations';

interface CheckResult {
    status: 'passed' | 'failed';
    summary: string;
    build: { ok: boolean; ms: number; pages: number; output: string | null };
    routes: Array<{ path: string; ok: boolean; problems: string[] }>;
    accessibility: Array<{ path: string; rule: string; impact: string | null; help: string; count: number }>;
    contract: Array<{ check: string; ok: boolean; detail?: string }>;
    flows: Array<{ name: string; passed: boolean; failedStep: string | null; detail: string | null }>;
    ranAt: string;
}

export function failuresOf(result: CheckResult): string[] {
    return [
        ...(result.build.ok ? [] : [`The build failed: ${result.build.output?.split('\n').slice(-8).join('\n') ?? ''}`]),
        ...result.routes.filter(route => !route.ok).map(route => `${route.path}: ${route.problems.join('; ')}`),
        ...result.accessibility.map(issue => `${issue.path}: ${issue.help} (${issue.rule}, ${issue.count}×)`),
        ...result.contract.filter(item => !item.ok).map(item => `${item.check}${item.detail ? `: ${item.detail}` : ''}`),
        ...result.flows.filter(flow => !flow.passed).map(flow => `Flow ${flow.name} failed at ${flow.failedStep ?? 'a step'}${flow.detail ? `: ${flow.detail}` : ''}`),
    ];
}

function Row({ ok, children }: { ok: boolean; children: React.ReactNode }) {
    return (
        <li className="flex items-start gap-2 text-sm">
            {ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-green-600" /> : <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />}
            <span>{children}</span>
        </li>
    );
}

export function ChecksChip({ designId, version, onOpen }: { designId: string; version: number | null; onOpen: () => void }) {
    const { data, isPending } = useQuery({ queryKey: ['endofszn', 'studioDesignCheck', designId, version], queryFn: () => api.query(checkDocument, { design: designId, version }) });
    const result = (data?.studioDesignCheck ?? null) as CheckResult | null;
    const failures = result ? failuresOf(result) : [];
    const failed = !!result && (result.status === 'failed' || failures.length > 0);
    const label = isPending ? 'Checks…' : !result ? 'Not checked yet' : failed ? `${failures.length || 1} problem${failures.length > 1 ? 's' : ''}` : 'Checks passed';
    return (
        <Button size="sm" variant="outline" onClick={onOpen} aria-label={`Checks: ${label}`}>
            {failed ? <CircleAlertIcon className="text-destructive" /> : result ? <CheckCircle2Icon className="text-green-600" /> : <CircleDashedIcon />}
            {label}
        </Button>
    );
}

export function ChecksTab({ designId, version, canEdit, onFix }: { designId: string; version: number | null; canEdit: boolean; onFix: (text: string) => void }) {
    const queryClient = useQueryClient();
    const key = ['endofszn', 'studioDesignCheck', designId, version];
    const { data, isPending } = useQuery({ queryKey: key, queryFn: () => api.query(checkDocument, { design: designId, version }) });
    const result = (data?.studioDesignCheck ?? null) as CheckResult | null;
    const run = useMutation({
        mutationFn: () => api.mutate(runCheckDocument, { design: designId, version }),
        onSuccess: next => queryClient.setQueryData(key, { studioDesignCheck: next.runStudioDesignCheck }),
        onError: error => toast.error(errorMessage(error, 'Something went wrong. Try again.')),
    });
    const failures = result ? failuresOf(result) : [];

    return (
        <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
                <div className="flex items-center gap-2 text-sm">
                    {result ? <Badge variant={result.status === 'passed' ? 'success' : 'destructive'}>{result.status === 'passed' ? 'Passed' : 'Failed'}</Badge> : <Badge variant="outline">{isPending ? 'Loading' : 'Not run yet'}</Badge>}
                    <span className="text-muted-foreground">{result ? `${result.summary} · ${new Date(result.ranAt).toLocaleString()}` : `Checks run on every version in the background${version ? '' : ', and on the draft when you ask'}.`}</span>
                </div>
                <div className="flex gap-2">
                    {canEdit && failures.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => onFix(`The version checks failed. Fix these, then run studio check:\n${failures.map(line => `- ${line}`).join('\n')}`)}>
                            <WandSparklesIcon /> Ask the assistant to fix
                        </Button>
                    )}
                    {canEdit && (
                        <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
                            {run.isPending ? 'Checking…' : 'Run checks'}
                        </Button>
                    )}
                </div>
            </div>
            {result && (
                <div className="flex-1 space-y-5 overflow-auto p-4">
                    <section>
                        <h3 className="mb-2 text-sm font-semibold">Build</h3>
                        <ul className="space-y-1">
                            <Row ok={result.build.ok}>{result.build.ok ? `Built and prerendered ${result.build.pages} pages in ${(result.build.ms / 1000).toFixed(1)} s` : 'The production build failed'}</Row>
                        </ul>
                        {!result.build.ok && result.build.output && <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs">{result.build.output}</pre>}
                    </section>
                    <section>
                        <h3 className="mb-2 text-sm font-semibold">Pages on a phone</h3>
                        <ul className="space-y-1">
                            {result.routes.map(route => (
                                <Row key={route.path} ok={route.ok}>
                                    {route.path}
                                    {route.problems.length ? `: ${route.problems.join('; ')}` : ''}
                                </Row>
                            ))}
                        </ul>
                    </section>
                    <section>
                        <h3 className="mb-2 text-sm font-semibold">Accessibility</h3>
                        <ul className="space-y-1">
                            {result.accessibility.length === 0 && <Row ok>No serious or critical issues</Row>}
                            {result.accessibility.map(issue => (
                                <Row key={`${issue.path}-${issue.rule}`} ok={false}>
                                    {issue.path}: {issue.help} ({issue.rule}, {issue.count}×)
                                </Row>
                            ))}
                        </ul>
                    </section>
                    <section>
                        <h3 className="mb-2 text-sm font-semibold">What every storefront needs</h3>
                        <ul className="space-y-1">
                            {result.contract.map(item => (
                                <Row key={item.check} ok={item.ok}>
                                    {item.check}
                                    {item.detail ? `: ${item.detail}` : ''}
                                </Row>
                            ))}
                        </ul>
                    </section>
                    {result.flows.length > 0 && (
                        <section>
                            <h3 className="mb-2 text-sm font-semibold">Saved flows</h3>
                            <ul className="space-y-1">
                                {result.flows.map(flow => (
                                    <Row key={flow.name} ok={flow.passed}>
                                        {flow.name}
                                        {flow.passed ? '' : ` failed at ${flow.failedStep ?? 'a step'}${flow.detail ? `: ${flow.detail}` : ''}`}
                                    </Row>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>
            )}
        </div>
    );
}
