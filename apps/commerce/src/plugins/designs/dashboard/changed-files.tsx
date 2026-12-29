import { useQuery } from '@tanstack/react-query';
import { api } from '@vendure/dashboard';
import { diffDocument, designKey } from './operations';

const STATUS: Record<string, { label: string; className: string }> = {
    A: { label: 'Added', className: 'text-green-700 dark:text-green-400' },
    M: { label: 'Changed', className: 'text-amber-700 dark:text-amber-400' },
    D: { label: 'Deleted', className: 'text-destructive' },
    R: { label: 'Renamed', className: 'text-blue-700 dark:text-blue-400' },
};

/** The files that differ between two revisions (older first). */
export function ChangedFiles({ designId, from, to, onOpen }: { designId: string; from: string; to: string; onOpen?: (path: string) => void }) {
    const { data, isPending, isError } = useQuery({
        queryKey: [...designKey(designId), 'diff', from, to],
        queryFn: () => api.query(diffDocument, { id: designId, from, to }),
        enabled: from !== to,
    });
    if (from === to) return <p className="text-sm text-muted-foreground">These are the same.</p>;
    if (isPending) return <p className="text-sm text-muted-foreground">Comparing…</p>;
    if (isError) return <p className="text-sm text-muted-foreground">We couldn't compare these. Try again in a moment.</p>;
    const changes = data?.artifact?.diff ?? [];
    if (!changes.length) return <p className="text-sm text-muted-foreground">No files differ.</p>;
    return (
        <ul className="space-y-0.5">
            {changes.map(change => {
                const status = STATUS[change.status] ?? { label: change.status, className: '' };
                const content = (
                    <>
                        <span className={`w-16 shrink-0 text-xs font-medium ${status.className}`}>{status.label}</span>
                        <span className="truncate font-mono text-xs">{change.path}</span>
                    </>
                );
                return (
                    <li key={`${change.status}:${change.path}`}>
                        {onOpen && change.status !== 'D' ? (
                            <button type="button" className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-muted" onClick={() => onOpen(change.path)} title={`Open ${change.path} in Code`}>
                                {content}
                            </button>
                        ) : (
                            <div className="flex items-center gap-2 px-1 py-1">{content}</div>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}
