import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Badge, Button, Input, Popover, PopoverContent, PopoverTrigger, toast } from '@vendure/dashboard';
import { ChevronDownIcon, GitCompareIcon, GitPullRequestIcon, HistoryIcon, ImageOffIcon, LoaderCircleIcon, XIcon } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';
import { formatDate, type Revision, revisionLabel, revisionRef, sameRevision, useDraftInfo } from './common';
import { type Design, designPictureDocument, designPictureKey, designsKey, type LiveVersion, openDraftDocument } from './operations';

interface PickerProps {
    design: Design;
    live: LiveVersion | null;
    selected: Revision;
    canEdit: boolean;
    onSelect: (revision: Revision) => void;
    onCompare: () => void;
    onPublish: (version: number) => void;
}

/** Versions shown at first; more load on request, so a long history costs nothing until it's asked for. */
const PAGE = 50;
/** Pointing at a row waits this long before its picture loads, so scrolling past rows loads nothing. */
const POINT_DELAY_MS = 150;

/** What this person has already looked at, per design: change request number to the update they saw (this browser only). */
function useSeen(design: string) {
    const key = `endofszn.designs.seen.${design}`;
    const [seen, setSeen] = useState<Record<number, string>>(() => {
        try {
            return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<number, string>;
        } catch {
            return {};
        }
    });
    const markSeen = (number: number, updatedAt: string) => {
        const next = { ...seen, [number]: updatedAt };
        setSeen(next);
        try {
            localStorage.setItem(key, JSON.stringify(next));
        } catch {
            // Private windows: "new" just stays until the page reloads.
        }
    };
    return { seen, markSeen };
}

function whenGroup(date: string): string {
    const days = (Date.now() - new Date(date).getTime()) / 86_400_000;
    if (new Date(date).toDateString() === new Date().toDateString()) return 'Today';
    if (days < 7) return 'This week';
    if (days < 31) return 'This month';
    return 'Earlier';
}

/**
 * The version button: a plain list of the design's versions, newest first, each with the change requests (drafts) that
 * started from it, and one picture beside it for the row you point at. Drafts on the latest version are listed; drafts
 * on older versions fold into one line unless something in them is new. Long histories load a page at a time.
 */
export function VersionPicker({ design, live, selected, canEdit, onSelect, onCompare, onPublish }: PickerProps) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [shown, setShown] = useState(PAGE);
    const [unfolded, setUnfolded] = useState<Set<number>>(new Set());
    const [pointed, setPointed] = useState<Revision>(selected);
    const pointTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const info = useDraftInfo(design.id);
    const { seen, markSeen } = useSeen(design.id);
    const liveHere = live?.artifact.id === design.id ? live.version : null;
    const versions = useMemo(() => [...design.versions].sort((a, b) => b.number - a.number), [design.versions]);
    const latest = versions[0]?.number ?? 0;
    const drafts = design.changeRequests.filter(cr => cr.status === 'open');
    const isNew = (cr: (typeof drafts)[number]) => cr.openedBy.startsWith('Assistant') && seen[cr.number] !== cr.updatedAt;
    const startOf = (number: number) => info.get(number)?.startedFrom ?? latest;
    const hasWork = (number: number) => info.get(number)?.changed !== false;
    const query = search.trim().toLowerCase();
    const matches = (title: string, label: string) => !query || title.toLowerCase().includes(query) || label.toLowerCase().includes(query);

    useEffect(() => {
        if (open) setPointed(selected);
    }, [open]);
    // A click in the preview beside it lands in the preview's own frame, which the popover never hears about; the page
    // does see its window lose focus to that frame, so the picker closes then as for any click outside it.
    useEffect(() => {
        if (!open) return;
        const onBlur = () => {
            if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
        };
        window.addEventListener('blur', onBlur);
        return () => window.removeEventListener('blur', onBlur);
    }, [open]);
    useEffect(() => () => clearTimeout(pointTimer.current), []);

    const point = (revision: Revision) => {
        clearTimeout(pointTimer.current);
        pointTimer.current = setTimeout(() => setPointed(revision), POINT_DELAY_MS);
    };
    const choose = (revision: Revision) => {
        if (revision.kind === 'cr') {
            const cr = drafts.find(item => item.number === revision.number);
            if (cr) markSeen(cr.number, cr.updatedAt);
        }
        onSelect(revision);
        setOpen(false);
    };

    let lastGroup = '';
    const rows: ReactNode[] = [];
    for (const version of versions.slice(0, query ? versions.length : shown)) {
        const onThis = drafts.filter(cr => startOf(cr.number) === version.number && matches(cr.title, `Draft ${cr.number}`));
        const versionMatches = matches(version.title, `Version ${version.number}`);
        if (!versionMatches && !onThis.length) continue;
        const group = whenGroup(version.createdAt);
        if (group !== lastGroup) {
            rows.push(
                <p key={`group-${group}-${version.number}`} className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
                    {group}
                </p>,
            );
            lastGroup = group;
        }
        const revision: Revision = { kind: 'version', number: version.number };
        rows.push(
            <Row
                key={`v${version.number}`}
                mark={version.number === liveHere ? 'live' : version.number === latest ? 'latest' : 'version'}
                label={`Version ${version.number}`}
                title={version.title}
                side={version.number === liveHere ? <Badge variant="success">Live</Badge> : version.number === latest ? <Badge variant="primary">Latest</Badge> : formatDate(version.createdAt)}
                selected={sameRevision(selected, revision)}
                pointed={sameRevision(pointed, revision)}
                onPoint={() => point(revision)}
                onChoose={() => choose(revision)}
            />,
        );
        if (!onThis.length) continue;
        const listed = version.number === latest || unfolded.has(version.number) || onThis.some(isNew) || !!query;
        if (listed) {
            for (const cr of onThis) {
                const draft: Revision = { kind: 'cr', number: cr.number };
                rows.push(
                    <Row
                        key={`cr${cr.number}`}
                        indent
                        mark={isNew(cr) ? 'new' : 'draft'}
                        label={`Draft ${cr.number}`}
                        title={cr.title}
                        side={
                            !hasWork(cr.number) ? 'Nothing changed yet' : isNew(cr) ? <Badge className="bg-violet-600 text-white">New</Badge> : version.number === latest ? '' : `from v${version.number}`
                        }
                        selected={sameRevision(selected, draft)}
                        pointed={sameRevision(pointed, draft)}
                        onPoint={() => point(draft)}
                        onChoose={() => choose(draft)}
                    />,
                );
            }
            if (version.number !== latest && unfolded.has(version.number)) {
                rows.push(<FoldButton key={`fold${version.number}`} label="Hide drafts" onClick={() => setUnfolded(toggled(unfolded, version.number))} />);
            }
        } else {
            rows.push(
                <FoldButton
                    key={`fold${version.number}`}
                    label={`${onThis.length} draft${onThis.length === 1 ? '' : 's'} from version ${version.number}`}
                    onClick={() => setUnfolded(toggled(unfolded, version.number))}
                />,
            );
        }
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={<Button variant="outline" size="sm" />}>
                {selected.kind === 'cr' ? <GitPullRequestIcon /> : <HistoryIcon />}
                {revisionLabel(selected)}
                {selected.kind === 'version' && selected.number === liveHere && <Badge variant="success">Live</Badge>}
                <ChevronDownIcon />
            </PopoverTrigger>
            <PopoverContent align="start" className="grid h-[34rem] max-h-[75vh] w-[48rem] max-w-[95vw] grid-cols-[20rem_minmax(0,1fr)] gap-0 p-0">
                <div className="flex min-h-0 flex-col border-r">
                    <div className="flex gap-1.5 border-b p-2">
                        <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search" aria-label="Search versions and drafts" className="h-8" />
                        {liveHere !== null && (
                            <Button size="sm" variant="outline" onClick={() => setPointed({ kind: 'version', number: liveHere })}>
                                Live
                            </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setPointed({ kind: 'version', number: latest })}>
                            Latest
                        </Button>
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto p-1.5" role="listbox" aria-label="Versions and drafts">
                        {rows.length ? rows : <p className="p-3 text-sm text-muted-foreground">Nothing matches.</p>}
                        {!query && versions.length > shown && <FoldButton label={`Show older versions (${versions.length - shown} more)`} onClick={() => setShown(shown + PAGE)} />}
                    </div>
                    <button type="button" className="flex items-center gap-2 border-t px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => {
                            onCompare();
                            setOpen(false);
                        }}
                    >
                        <GitCompareIcon className="size-4" /> Compare two versions…
                    </button>
                </div>
                <Peek
                    design={design}
                    revision={pointed}
                    latest={latest}
                    liveHere={liveHere}
                    startedFrom={pointed.kind === 'cr' ? startOf(pointed.number) : null}
                    canEdit={canEdit}
                    onOpen={() => choose(pointed)}
                    onPublish={number => {
                        onPublish(number);
                        setOpen(false);
                    }}
                    onDrafted={number => choose({ kind: 'cr', number })}
                    onClose={() => setOpen(false)}
                />
            </PopoverContent>
        </Popover>
    );
}

const toggled = (set: Set<number>, value: number) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
};

const MARKS: Record<string, string> = {
    live: 'size-2.5 rounded-full bg-emerald-600',
    latest: 'size-2.5 rounded-full bg-primary',
    version: 'size-2.5 rounded-full border-2 border-muted-foreground',
    draft: 'size-2.5 rounded-[3px] border-2 border-dashed border-orange-500',
    new: 'size-2.5 rounded-full bg-violet-600',
};

function Row(props: { mark: string; label: string; title: string; side: ReactNode; indent?: boolean; selected: boolean; pointed: boolean; onPoint: () => void; onChoose: () => void }) {
    return (
        <button
            type="button"
            role="option"
            aria-selected={props.selected}
            onMouseEnter={props.onPoint}
            onFocus={props.onPoint}
            onClick={props.onChoose}
            className={`grid w-full grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm ${props.indent ? 'pl-7' : 'pl-2'} ${props.selected ? 'bg-primary/10' : props.pointed ? 'bg-muted' : 'hover:bg-muted'}`}
        >
            <span className={MARKS[props.mark]} aria-hidden />
            <span className="truncate">
                {props.indent ? props.label : <span className="font-medium">{props.label}</span>} · {props.title}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{props.side}</span>
        </button>
    );
}

function FoldButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button type="button" className="w-full rounded-md py-1 pr-2 pl-7 text-left text-xs text-primary hover:underline" onClick={onClick}>
            {label}
        </button>
    );
}

/** The pointed row, large: its one picture (never building anything), what it is, and what can be done with it. */
function Peek(props: {
    design: Design;
    revision: Revision;
    latest: number;
    liveHere: number | null;
    startedFrom: number | null;
    canEdit: boolean;
    onOpen: () => void;
    onPublish: (version: number) => void;
    onDrafted: (number: number) => void;
    onClose: () => void;
}) {
    const { design, revision, latest, liveHere, startedFrom, canEdit } = props;
    const queryClient = useQueryClient();
    const ref = revisionRef(revision);
    const { data, isFetching } = useQuery({
        queryKey: designPictureKey(design.id, ref),
        queryFn: () => api.query(designPictureDocument, { design: design.id, revision: ref }),
        staleTime: 60_000,
    });
    const picture = data?.designPreview;
    const [drafting, setDrafting] = useState(false);
    const version = revision.kind === 'version' ? design.versions.find(item => item.number === revision.number) : undefined;
    const cr = revision.kind === 'cr' ? design.changeRequests.find(item => item.number === revision.number) : undefined;
    const leftOut = startedFrom !== null && startedFrom < latest ? design.versions.filter(item => item.number > startedFrom).sort((a, b) => a.number - b.number) : [];

    const newDraft = async () => {
        if (!version) return;
        setDrafting(true);
        try {
            const title = version.number === latest ? 'New changes' : `From version ${version.number}`;
            const opened = await api.mutate(openDraftDocument, { artifactId: design.id, title, fromVersion: version.number === latest ? null : version.number });
            await queryClient.invalidateQueries({ queryKey: designsKey });
            props.onDrafted(opened.openDesignDraft.number);
        } catch (error) {
            toast.error(errorMessage(error, "The draft couldn't be opened. Try again."));
        } finally {
            setDrafting(false);
        }
    };

    return (
        <div className="flex min-h-0 flex-col gap-3 overflow-auto p-4">
            <div className="space-y-0.5">
                <div className="flex items-start gap-2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <h3 className="font-semibold">
                            {revisionLabel(revision)} · {version?.title ?? cr?.title ?? ''}
                        </h3>
                        {revision.kind === 'version' && revision.number === liveHere && <Badge variant="success">Live</Badge>}
                        {revision.kind === 'version' && revision.number === latest && <Badge variant="primary">Latest</Badge>}
                    </div>
                    <Button size="icon-sm" variant="ghost" aria-label="Close" title="Close" className="-mt-1 -mr-1 shrink-0" onClick={props.onClose}>
                        <XIcon />
                    </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                    {version ? `Saved ${formatDate(version.createdAt)} by ${version.author}` : cr ? `By ${cr.openedBy}, started from version ${startedFrom ?? latest}${startedFrom === latest ? ', the latest' : ''}` : ''}
                </p>
            </div>
            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-md border bg-muted/40">
                {picture?.thumbnail ? (
                    <img key={picture.thumbnail} src={picture.thumbnail} alt={`${revisionLabel(revision)} of ${design.name}`} className="h-full w-full object-cover object-top" />
                ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1.5 p-4 text-center text-xs text-muted-foreground">
                        {isFetching || picture?.status === 'building' ? <LoaderCircleIcon className="size-4 animate-spin" /> : <ImageOffIcon className="size-4" />}
                        {isFetching ? 'Loading the picture…' : picture?.status === 'building' ? 'Its preview is building.' : 'No picture yet. Open it to build its preview.'}
                    </div>
                )}
            </div>
            {leftOut.length > 0 && (
                <p className="rounded-md border border-amber-400/50 bg-amber-50 p-2.5 text-xs dark:bg-amber-950">
                    Merging makes version {latest + 1} exactly this draft, without what {leftOut.length === 1 ? `version ${leftOut[0].number}` : `versions ${leftOut[0].number} to ${leftOut[leftOut.length - 1].number}`} added (
                    {leftOut.map(item => item.title).join(', ')}). {leftOut.length === 1 ? 'It stays' : 'They stay'} in the history.
                </p>
            )}
            <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" onClick={props.onOpen}>
                    Open
                </Button>
                {canEdit && version && version.number !== liveHere && (
                    <Button size="sm" variant="outline" onClick={() => props.onPublish(version.number)}>
                        Publish…
                    </Button>
                )}
                {canEdit && version && (
                    <Button size="sm" variant="outline" disabled={drafting} onClick={() => void newDraft()}>
                        {drafting ? 'Opening…' : 'New draft from here'}
                    </Button>
                )}
            </div>
        </div>
    );
}
