import { useQueries, useQuery } from '@tanstack/react-query';
import { api, DashboardBaseWidget, EmptyState, ErrorState, INSIGHTS_WIDGET_QUERY_KEY, LoadingState, useNavigate } from '@vendure/dashboard';
import { GitMergeIcon, GitPullRequestIcon, RocketIcon, TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { checkState, useDesignsLive, useInStore } from './common';
import { designsDocument, designsKey, diffDocument } from './operations';

const MAX_OVERLAP_CHECKS = 12;

interface Item {
    key: string;
    icon: ReactNode;
    text: string;
    detail: string;
    to: string;
    search: Record<string, string>;
}

/** Insights: change requests ready to merge, versions ready to publish, and change requests that touch the same files. */
export function ChangesWaitingWidget() {
    const navigate = useNavigate();
    const inStore = useInStore();
    useDesignsLive();
    const { data, isPending, isError, refetch } = useQuery({ queryKey: [INSIGHTS_WIDGET_QUERY_KEY, ...designsKey, 'waiting'], enabled: inStore, queryFn: () => api.query(designsDocument, {}) });
    const designs = data?.artifacts ?? [];
    const live = data?.liveVersion ?? null;
    const open = designs.flatMap(design => design.changeRequests.map(cr => ({ design, cr }))).slice(0, MAX_OVERLAP_CHECKS);
    const diffs = useQueries({
        queries: open.map(({ design, cr }) => ({
            queryKey: [...designsKey, 'design', design.id, 'diff', 'main', `cr/${cr.number}`],
            queryFn: () => api.query(diffDocument, { id: design.id, from: 'main', to: `cr/${cr.number}` }),
        })),
    });

    const items: Item[] = [];
    for (const { design, cr } of open) {
        if (checkState(cr.checks) === 'passed')
            items.push({ key: `merge-${design.id}-${cr.number}`, icon: <GitMergeIcon className="size-4 text-green-600" />, text: `#${cr.number} ${cr.title}`, detail: `${design.name} · checks passed, ready to merge`, to: `/designs/${design.id}`, search: { at: `cr/${cr.number}` } });
    }
    const liveDesign = live ? designs.find(design => design.id === live.artifact.id) : undefined;
    const newer = live && liveDesign ? liveDesign.versions.filter(version => version.number > live.version) : [];
    if (newer.length && liveDesign)
        items.push({
            key: 'publish',
            icon: <RocketIcon className="size-4 text-primary" />,
            text: newer.length === 1 ? `Version ${newer[0].number}: ${newer[0].title}` : `${newer.length} versions newer than the live one`,
            detail: `${liveDesign.name} · ready to publish`,
            to: `/designs/${liveDesign.id}`,
            search: { at: `v${newer[0].number}` },
        });
    open.forEach(({ design, cr }, index) => {
        const mineFiles = new Set(diffs[index]?.data?.artifact?.diff.map(change => change.path) ?? []);
        open.slice(index + 1).forEach(({ design: other, cr: otherCr }, offset) => {
            if (other.id !== design.id) return;
            const shared = (diffs[index + 1 + offset]?.data?.artifact?.diff ?? []).filter(change => mineFiles.has(change.path));
            if (shared.length)
                items.push({
                    key: `overlap-${design.id}-${cr.number}-${otherCr.number}`,
                    icon: <TriangleAlertIcon className="size-4 text-amber-600" />,
                    text: `#${cr.number} and #${otherCr.number} change the same files`,
                    detail: `${design.name} · ${shared.slice(0, 3).map(change => change.path.split('/').pop()).join(', ')}${shared.length > 3 ? ` and ${shared.length - 3} more` : ''}. Merging one may need the other updated.`,
                    to: `/designs/${design.id}`,
                    search: { view: 'compare', from: `cr/${cr.number}`, to: `cr/${otherCr.number}` },
                });
        });
    });

    return (
        <DashboardBaseWidget id="endofszn-designs-changes-waiting" title="Changes waiting" description="Storefront design work ready for you.">
            {!inStore ? (
                <Centered>
                    <p className="text-sm text-muted-foreground">Choose a store to see its design work.</p>
                </Centered>
            ) : isPending ? (
                <Centered>
                    <LoadingState variant="spinner" label="Loading…" />
                </Centered>
            ) : isError ? (
                <Centered>
                    <ErrorState className="border-0" title="We couldn't load your designs" onRetry={() => refetch()} retryLabel="Try again" />
                </Centered>
            ) : items.length === 0 ? (
                <Centered>
                    <EmptyState className="border-0" illustration={null} icon={<GitPullRequestIcon />} title="Nothing waiting" description="Change requests ready to merge and versions ready to publish show here." />
                </Centered>
            ) : (
                <ul className="space-y-1">
                    {items.map(item => (
                        <li key={item.key}>
                            <button type="button" className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => void navigate({ to: item.to, search: item.search } as never)}>
                                <span className="mt-0.5">{item.icon}</span>
                                <span className="min-w-0">
                                    <span className="block truncate text-sm font-medium">{item.text}</span>
                                    <span className="block text-xs text-muted-foreground">{item.detail}</span>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </DashboardBaseWidget>
    );
}

function Centered({ children }: { children: ReactNode }) {
    return <div className="flex h-full w-full items-center justify-center">{children}</div>;
}
