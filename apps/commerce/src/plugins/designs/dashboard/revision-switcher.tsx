import { Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@vendure/dashboard';
import { ChevronDownIcon, GitCompareIcon, GitPullRequestIcon, HistoryIcon } from 'lucide-react';
import { CheckBadge } from './checks';
import { formatDate, type Revision, revisionLabel, sameRevision } from './common';
import type { Design, LiveVersion } from './operations';

interface SwitcherProps {
    design: Design;
    live: LiveVersion | null;
    selected: Revision;
    onSelect: (revision: Revision) => void;
    onCompare: () => void;
}

/** Pick what the page shows: a version on main (newest first) or an open change request. */
export function RevisionSwitcher({ design, live, selected, onSelect, onCompare }: SwitcherProps) {
    const liveHere = live?.artifact.id === design.id ? live.version : null;
    const open = design.changeRequests.filter(cr => cr.status === 'open');
    const isSelected = (revision: Revision) => sameRevision(selected, revision);
    return (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                {selected.kind === 'cr' ? <GitPullRequestIcon /> : <HistoryIcon />}
                {revisionLabel(selected)}
                {selected.kind === 'version' && selected.number === liveHere && <Badge variant="success">Live</Badge>}
                <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[70vh] w-[26rem] overflow-auto">
                <DropdownMenuGroup>
                    <DropdownMenuLabel>Versions</DropdownMenuLabel>
                    {design.versions.map(version => (
                        <DropdownMenuItem key={version.number} onClick={() => onSelect({ kind: 'version', number: version.number })} className={isSelected({ kind: 'version', number: version.number }) ? 'bg-muted' : ''}>
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-2">
                                    <span className="font-medium">Version {version.number}</span>
                                    {version.number === liveHere && <Badge variant="success">Live</Badge>}
                                    <span className="ml-auto">
                                        <CheckBadge checks={version.checks} labels={{ passed: 'Ready to publish', failed: 'Page checks failed', none: 'Not checked' }} />
                                    </span>
                                </div>
                                <p className="truncate text-sm">{version.title}</p>
                                <p className="text-xs text-muted-foreground">
                                    {version.author} · {formatDate(version.createdAt)}
                                </p>
                            </div>
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                    <DropdownMenuLabel>Open change requests</DropdownMenuLabel>
                    {open.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">None open</p>}
                    {open.map(cr => (
                        <DropdownMenuItem key={cr.number} onClick={() => onSelect({ kind: 'cr', number: cr.number })} className={isSelected({ kind: 'cr', number: cr.number }) ? 'bg-muted' : ''}>
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-2">
                                    <span className="font-medium">#{cr.number}</span>
                                    <span className="truncate">{cr.title}</span>
                                    <span className="ml-auto shrink-0">
                                        <CheckBadge checks={cr.checks} />
                                    </span>
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    Opened by {cr.openedBy} · updated {formatDate(cr.updatedAt)}
                                </p>
                            </div>
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onCompare}>
                    <GitCompareIcon /> Compare two versions…
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
