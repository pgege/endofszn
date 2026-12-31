import { Button, Select, SelectContent, SelectItem, SelectTrigger } from '@vendure/dashboard';
import { ArrowLeftRightIcon, ChevronsLeftIcon, ChevronsRightIcon, ColumnsIcon, HourglassIcon, MonitorIcon, SmartphoneIcon, SquareIcon } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { ChangedFiles } from './changed-files';
import { parseRevision, type Revision, revisionLabel, revisionRef, sameRevision, useDesignPreview } from './common';
import type { Design } from './operations';
import { OpenPreviewButton } from './preview-pane';
import { ScaledFrame, type Viewport } from './scaled-frame';

interface CompareProps {
    design: Design;
    from: Revision;
    to: Revision;
    onChange: (from: Revision, to: Revision) => void;
}

type Mode = 'single' | 'slider';
type Devices = 'phone' | 'desktop' | 'both';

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
            <SelectTrigger className="h-8 w-56 min-w-0 text-xs" aria-label={label}>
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

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: string; icon: React.ReactNode; name?: string }>; onChange: (value: T) => void; label: string }) {
    return (
        <div role="group" aria-label={label} className="flex items-center rounded-md border p-0.5">
            {options.map(option => (
                <Button key={option.value} size="sm" variant={value === option.value ? 'secondary' : 'ghost'} aria-pressed={value === option.value} aria-label={option.name} title={option.name} onClick={() => onChange(option.value)}>
                    {option.icon} {option.label}
                </Button>
            ))}
        </div>
    );
}

function Frame({ url, title }: { url: string | null; title: string }) {
    if (!url) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 bg-muted/40 p-6 text-center">
                <HourglassIcon className="size-6 text-muted-foreground" />
                <p className="text-sm font-medium">Preview is being built</p>
            </div>
        );
    }
    return <iframe key={url} src={url} title={title} className="absolute inset-0 block h-full w-full bg-white" />;
}

/**
 * Before over after on one device: the divider reveals one or the other. Drag it, or double-click it to show only one
 * side (and again to go back to half and half); the arrows at its ends do the same.
 */
function SliderStage({ viewport, before, after, split, onSplit }: { viewport: Viewport; before: { url: string | null; title: string }; after: { url: string | null; title: string }; split: number; onSplit: (split: number) => void }) {
    const stage = useRef<HTMLDivElement>(null);
    const [dragging, setDragging] = useState(false);
    const move = (event: ReactPointerEvent) => {
        const rect = stage.current?.getBoundingClientRect();
        if (!rect || !dragging) return;
        onSplit(Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)));
    };
    const overlay = (
        <div
            ref={stage}
            className={`absolute inset-0 ${dragging ? 'cursor-col-resize' : 'pointer-events-none'}`}
            onPointerMove={move}
            onPointerUp={() => setDragging(false)}
            onPointerLeave={() => setDragging(false)}
        >
            <div className="pointer-events-auto absolute inset-y-0 flex w-6 -translate-x-1/2 cursor-col-resize justify-center" style={{ left: `${split}%` }} onPointerDown={event => {
                event.currentTarget.setPointerCapture?.(event.pointerId);
                setDragging(true);
            }} onDoubleClick={() => onSplit(split > 2 && split < 98 ? (split >= 50 ? 100 : 0) : 50)} role="separator" aria-orientation="vertical" aria-valuenow={Math.round(split)} aria-label="Drag to reveal before or after" tabIndex={0} onKeyDown={event => {
                if (event.key === 'ArrowLeft') onSplit(Math.max(0, split - 5));
                if (event.key === 'ArrowRight') onSplit(Math.min(100, split + 5));
            }}>
                <div className="h-full w-0.5 bg-primary shadow" />
                <div className="absolute top-1/2 flex -translate-y-1/2 gap-0.5 rounded-full border bg-background p-0.5 shadow">
                    <button type="button" className="rounded-full p-0.5 hover:bg-muted" aria-label="Show only after" title="Show only after" onClick={() => onSplit(0)}>
                        <ChevronsLeftIcon className="size-3.5" />
                    </button>
                    <button type="button" className="rounded-full p-0.5 hover:bg-muted" aria-label="Show only before" title="Show only before" onClick={() => onSplit(100)}>
                        <ChevronsRightIcon className="size-3.5" />
                    </button>
                </div>
            </div>
            <span className="absolute left-2 top-2 rounded bg-background/90 px-1.5 py-0.5 text-[11px] font-medium shadow">Before</span>
            <span className="absolute right-2 top-2 rounded bg-background/90 px-1.5 py-0.5 text-[11px] font-medium shadow">After</span>
        </div>
    );
    return (
        <ScaledFrame viewport={viewport} overlay={overlay}>
            {/* While dragging, the pages don't take the pointer, so the divider follows it. */}
            <div className={`absolute inset-0 ${dragging ? 'pointer-events-none' : ''}`}>
                <Frame url={after.url} title={after.title} />
                <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
                    <Frame url={before.url} title={before.title} />
                </div>
            </div>
        </ScaledFrame>
    );
}

/**
 * Two revisions compared on a phone, a desktop or both: one at a time at full size, or one over the other with a
 * divider to drag. Desktop is shown at its real width, scaled to fit. The files that differ are a click away.
 */
export function CompareView({ design, from, to, onChange }: CompareProps) {
    const [mode, setMode] = useState<Mode>('slider');
    const [devices, setDevices] = useState<Devices>('both');
    const [showing, setShowing] = useState<'before' | 'after'>('after');
    const [split, setSplit] = useState(50);
    const same = sameRevision(from, to);
    // Each side's preview, asked like the preview pane's (built if needed; refreshed when a build finishes).
    const before = { url: useDesignPreview(design.id, from).preview?.url ?? null, title: `Before: ${revisionLabel(from)}` };
    const after = { url: useDesignPreview(design.id, to).preview?.url ?? null, title: `After: ${revisionLabel(to)}` };
    const viewports: Viewport[] = devices === 'both' ? ['desktop', 'phone'] : [devices];

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
                <span className="text-xs font-medium text-muted-foreground">Before</span>
                <RevisionSelect design={design} value={from} onChange={revision => onChange(revision, to)} label="Before: which version" />
                <Button size="icon-sm" variant="ghost" aria-label="Swap before and after" title="Swap" onClick={() => onChange(to, from)}>
                    <ArrowLeftRightIcon />
                </Button>
                <span className="text-xs font-medium text-muted-foreground">After</span>
                <RevisionSelect design={design} value={to} onChange={revision => onChange(from, revision)} label="After: which version" />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Toggle<Mode>
                        label="How to compare"
                        value={mode}
                        onChange={setMode}
                        options={[
                            { value: 'slider', label: 'Side by side', icon: <ColumnsIcon /> },
                            { value: 'single', label: 'One at a time', icon: <SquareIcon /> },
                        ]}
                    />
                    <Toggle<Devices>
                        label="Devices"
                        value={devices}
                        onChange={setDevices}
                        options={[
                            { value: 'both', label: 'Both', icon: null },
                            { value: 'desktop', label: '', icon: <MonitorIcon />, name: 'Desktop' },
                            { value: 'phone', label: '', icon: <SmartphoneIcon />, name: 'Phone' },
                        ]}
                    />
                </div>
            </div>

            {same ? (
                <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">Pick two different versions to compare them.</div>
            ) : (
                <>
                    {mode === 'single' && (
                        <div className="flex items-center justify-center gap-2 border-b py-1.5">
                            <Toggle<'before' | 'after'>
                                label="Which to show"
                                value={showing}
                                onChange={setShowing}
                                options={[
                                    { value: 'before', label: `Before · ${revisionLabel(from)}`, icon: null },
                                    { value: 'after', label: `After · ${revisionLabel(to)}`, icon: null },
                                ]}
                            />
                            <OpenPreviewButton url={showing === 'before' ? before.url : after.url} />
                        </div>
                    )}
                    <div className={`flex min-h-0 flex-1 gap-4 bg-muted/30 p-4 ${devices === 'both' ? 'flex-col lg:flex-row' : ''}`}>
                        {viewports.map(viewport => (
                            <div key={viewport} className={`min-h-0 min-w-0 ${devices === 'both' ? (viewport === 'desktop' ? 'flex-[3]' : 'flex-1') : 'flex-1'}`}>
                                {mode === 'slider' ? (
                                    <SliderStage viewport={viewport} before={before} after={after} split={split} onSplit={setSplit} />
                                ) : (
                                    <ScaledFrame viewport={viewport}>
                                        <Frame {...(showing === 'before' ? before : after)} />
                                    </ScaledFrame>
                                )}
                            </div>
                        ))}
                    </div>
                </>
            )}

            <details className="shrink-0 border-t px-4 py-2">
                <summary className="cursor-pointer text-sm font-semibold">Files that differ</summary>
                <div className="max-h-48 overflow-auto pt-2">
                    {same ? <p className="text-sm text-muted-foreground">Pick two different versions to see what changed.</p> : <ChangedFiles designId={design.id} from={revisionRef(from)} to={revisionRef(to)} />}
                </div>
            </details>
        </div>
    );
}
