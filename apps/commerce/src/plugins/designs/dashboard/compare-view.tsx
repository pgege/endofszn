import { Select, SelectContent, SelectItem, SelectTrigger } from '@vendure/dashboard';
import { ChangedFiles } from './changed-files';
import { parseRevision, type Revision, revisionLabel, revisionRef } from './common';
import type { Design } from './operations';
import { type Device, OpenPreviewButton, PreviewPane } from './preview-pane';

interface CompareProps {
    design: Design;
    from: Revision;
    to: Revision;
    device: Device;
    previewOf: (revision: Revision) => string | null;
    onChange: (from: Revision, to: Revision) => void;
}

function RevisionSelect({ design, value, onChange, label }: { design: Design; value: Revision; onChange: (revision: Revision) => void; label: string }) {
    const options: Array<{ value: string; label: string }> = [
        ...design.versions.map(version => ({ value: `v${version.number}`, label: `Version ${version.number} · ${version.title}` })),
        ...design.changeRequests.filter(cr => cr.status === 'open').map(cr => ({ value: `cr/${cr.number}`, label: `Change request ${cr.number} · ${cr.title}` })),
    ];
    const current = options.find(option => option.value === revisionRef(value));
    return (
        <Select
            value={revisionRef(value)}
            onValueChange={next => {
                const parsed = parseRevision(next);
                if (parsed) onChange(parsed);
            }}
        >
            <SelectTrigger className="h-8 w-full min-w-0 text-xs" aria-label={label}>
                <span className="truncate">{current?.label ?? revisionLabel(value)}</span>
            </SelectTrigger>
            <SelectContent>
                {options.map(option => (
                    <SelectItem key={option.value} value={option.value}>
                        {option.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

/** Two revisions side by side, with the files that differ between them. */
export function CompareView({ design, from, to, device, previewOf, onChange }: CompareProps) {
    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="grid min-h-0 flex-1 grid-cols-2">
                {[
                    { side: 'Before', revision: from, set: (revision: Revision) => onChange(revision, to) },
                    { side: 'After', revision: to, set: (revision: Revision) => onChange(from, revision) },
                ].map(({ side, revision, set }, index) => (
                    <div key={side} className={`flex min-h-0 min-w-0 flex-col ${index === 0 ? 'border-r' : ''}`}>
                        <div className="flex min-w-0 items-center gap-2 border-b px-2 py-1.5">
                            <span className="shrink-0 text-xs font-medium text-muted-foreground">{side}</span>
                            <div className="min-w-0 flex-1">
                                <RevisionSelect design={design} value={revision} onChange={set} label={`${side}: which version`} />
                            </div>
                            <OpenPreviewButton url={previewOf(revision)} />
                        </div>
                        <div className="min-h-0 flex-1">
                            <PreviewPane url={previewOf(revision)} device={device} title={`${side}: ${revisionLabel(revision)}`} />
                        </div>
                    </div>
                ))}
            </div>
            <section className="max-h-48 shrink-0 overflow-auto border-t px-4 py-3">
                <h3 className="mb-2 text-sm font-semibold">Files that differ</h3>
                <ChangedFiles designId={design.id} from={revisionRef(from)} to={revisionRef(to)} />
            </section>
        </div>
    );
}
