import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useNavigate } from '@vendure/dashboard';
import { ArrowLeftIcon, CodeIcon, EyeIcon, GitCompareIcon, GitMergeIcon, LoaderCircleIcon, MoreHorizontalIcon, RocketIcon, WandSparklesIcon } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { CompareView } from './compare-view';
import { revisionLabel } from './common';
import { DraftDetails } from './draft-details';
import { CopyLinkButton } from './links';
import { NameDialog } from './name-dialog';
import { DeviceToggle, OpenPreviewButton, PreviewPane } from './preview-pane';
import { PublishDialog } from './publish-dialog';
import { ChecksDetails } from './revision-checks';
import { Tip } from './tip';
import { VersionDetails } from './version-details';
import { VersionPicker } from './version-picker';
import type { View, WorkspaceModel } from './workspace-model';

const CodeView = lazy(() => import('./code-view'));

/** Pieces both layouts of the design page use; each takes the page's model and draws one control or area. */
type Part = { model: WorkspaceModel };

export function BackToDesigns() {
    const navigate = useNavigate();
    return (
        <Tip label="Back to all designs">
            <Button variant="ghost" size="icon-sm" aria-label="Back to all designs" onClick={() => void navigate({ to: '/designs' })}>
                <ArrowLeftIcon />
            </Button>
        </Tip>
    );
}

export function RevisionPicker({ model }: Part) {
    return (
        <VersionPicker
            design={model.design}
            live={model.live}
            selected={model.selected}
            canEdit={model.canEdit}
            onSelect={revision => model.select(revision)}
            onPublish={model.publish}
            onCompare={() => model.showView('compare')}
        />
    );
}

const VIEWS: Array<{ view: View; label: string; tip: string; icon: typeof EyeIcon; owners?: boolean }> = [
    { view: 'preview', label: 'Preview', tip: 'Preview: the site as shoppers would see it', icon: EyeIcon },
    { view: 'code', label: 'Code', tip: "Code: read and edit the design's files yourself", icon: CodeIcon, owners: true },
    { view: 'compare', label: 'Compare', tip: 'Compare two versions or drafts side by side', icon: GitCompareIcon },
];

/** Preview, Code and Compare as one switch of icons, each named on hover. */
export function ViewSwitch({ model }: Part) {
    return (
        <div role="group" aria-label="View" className="flex items-center rounded-lg bg-muted p-0.5">
            {VIEWS.filter(item => !item.owners || model.canEdit).map(({ view, label, tip, icon: Icon }) => (
                <Tip key={view} label={tip}>
                    <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-pressed={model.view === view}
                        aria-label={label}
                        className={model.view === view ? 'bg-background shadow-sm hover:bg-background' : 'text-muted-foreground'}
                        onClick={() => model.showView(view)}
                    >
                        <Icon />
                    </Button>
                </Tip>
            ))}
        </div>
    );
}

/** The screen size and the preview's link, while previewing. */
export function PreviewTools({ model }: Part) {
    if (model.view !== 'preview') return null;
    const url = model.preview.preview?.url ?? null;
    return (
        <div className="flex items-center gap-0.5">
            <DeviceToggle device={model.device} onChange={model.setDevice} />
            <OpenPreviewButton url={url} />
            <CopyLinkButton url={url} what="Preview link" />
        </div>
    );
}

/**
 * How people change the design: they describe it and the assistant edits the code in a draft. Labelled and tinted so
 * it reads as the way to edit, and says who does the work.
 */
export function EditWithAssistant() {
    const assistant = useAssistant();
    if (!assistant.available) return null;
    return (
        <Tip label="Describe what to change, and the assistant edits the design in a draft for you to review. Nothing goes live until you publish.">
            <Button
                size="sm"
                variant="outline"
                aria-label="Edit with assistant"
                aria-expanded={assistant.open}
                className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
                onClick={assistant.toggle}
            >
                <WandSparklesIcon /> Edit with assistant
            </Button>
        </Tip>
    );
}

/**
 * The one main action for what's shown: Publish (or Live, or Roll back) on a version; on a draft, Merge, or Reopen when
 * it's closed. A merge that needs a read first (it leaves out newer versions, or the last try didn't merge) opens the
 * draft's details instead of merging at once.
 */
export function PrimaryAction({ model }: Part) {
    const { selected, cr, liveHere, draftActions: actions } = model;
    if (!model.canEdit || model.view === 'compare') return null;
    if (selected.kind === 'version') {
        const isLive = selected.number === liveHere;
        const rollBack = !isLive && !!liveHere && selected.number < liveHere;
        return (
            <Tip
                label={
                    isLive
                        ? 'Shoppers see this version. Open it to run the checks again.'
                        : rollBack
                          ? `Put shoppers back on version ${selected.number}, after its checks`
                          : 'Check this version, then put it live for shoppers'
                }
            >
                <Button size="sm" variant={isLive ? 'outline' : 'default'} onClick={() => model.publish(selected.number)}>
                    <RocketIcon /> {isLive ? 'Live' : rollBack ? 'Roll back to this' : 'Publish'}
                </Button>
            </Tip>
        );
    }
    if (!cr || cr.status === 'merged') return null;
    if (cr.status === 'closed')
        return (
            <Button size="sm" variant="outline" disabled={actions.busy} onClick={actions.reopen}>
                Reopen draft
            </Button>
        );
    if (actions.empty) return null;
    const readFirst = actions.leftOut.length > 0 || !!actions.refused;
    return (
        <Tip label={readFirst ? 'Read this before merging: the draft details open' : 'Make the next version from this draft. Nothing goes live until you publish it.'}>
            <Button size="sm" disabled={actions.busy} onClick={readFirst ? () => model.details.show('about') : actions.merge}>
                {actions.merging ? <LoaderCircleIcon className="animate-spin" /> : <GitMergeIcon />} {actions.merging ? 'Merging…' : 'Merge'}
            </Button>
        </Tip>
    );
}

export function DesignMenu({ model }: Part) {
    if (!model.canEdit) return null;
    const { cr, draftActions: actions } = model;
    return (
        <DropdownMenu>
            <Tip label="More: rename, duplicate, close the draft">
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => model.name({ kind: 'rename', design: model.design })}>Rename</DropdownMenuItem>
                <DropdownMenuItem onClick={() => model.name({ kind: 'duplicate', design: model.design })}>Duplicate</DropdownMenuItem>
                {cr?.status === 'open' && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={actions.busy} onClick={actions.close}>
                            Close this draft
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

/** What's shown and whether shoppers see it, in a few words. */
export function revisionSummary({ selected, cr, liveHere }: WorkspaceModel): string {
    if (selected.kind === 'cr') {
        if (cr?.status === 'merged') return `Draft ${selected.number} · merged as version ${cr.mergedVersion}`;
        if (cr?.status === 'closed') return `Draft ${selected.number} · closed`;
        return `Draft ${selected.number} · shoppers don't see it yet`;
    }
    return selected.number === liveHere ? `Version ${selected.number} · live, what shoppers see` : `Version ${selected.number} · not live`;
}

/** From a version, back to the person's own open draft. */
export function ContinueDraft({ model }: Part) {
    const { mine, selected, canEdit, view } = model;
    if (!mine || !canEdit || selected.kind !== 'version' || view === 'compare') return null;
    return (
        <Tip label={`Back to your open draft ${mine.number}: ${mine.title}`}>
            <Button size="sm" variant="ghost" onClick={() => model.select({ kind: 'cr', number: mine.number })}>
                Continue your draft {mine.number}
            </Button>
        </Tip>
    );
}

/** The open tab's content: the draft or version, or its checks. */
export function DetailsBody({ model }: Part) {
    const { design, cr, version, details, canEdit } = model;
    if (details.tab === 'checks') return <ChecksDetails design={design} selected={model.selected} checks={model.checks} draft={model.draft} canEdit={canEdit} />;
    if (cr) return <DraftDetails design={design} cr={cr} actions={model.draftActions} canEdit={canEdit} onOpenFile={model.openFile} onEditCode={() => model.showView('code')} />;
    if (version) return <VersionDetails design={design} version={version} liveHere={model.liveHere} canEdit={canEdit} onOpenFile={model.openFile} />;
    return null;
}

export const aboutLabel = (model: WorkspaceModel) => (model.selected.kind === 'cr' ? 'Draft' : 'Version');

/** The preview, the code or the comparison, filling the space the layout gives it. */
export function WorkspaceMain({ model }: Part) {
    const { design, selected, cr, latest, view } = model;
    if (view === 'compare') return <CompareView design={design} from={model.compare.from} to={model.compare.to} onChange={model.setCompare} />;
    if (view === 'code')
        return (
            <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading the editor…</p>}>
                <CodeView
                    designId={design.id}
                    revision={selected}
                    editable={model.editable}
                    readOnlyReason={
                        selected.kind === 'cr'
                            ? `This draft is ${cr?.status ?? 'not open'}, so it can't be edited. Reopen it to keep working on it.`
                            : `This is an older version. Open the latest version (${latest?.number}) to make changes.`
                    }
                    reveal={model.reveal}
                    onSaved={model.onSaved}
                />
            </Suspense>
        );
    return (
        <PreviewPane
            preview={model.preview.preview}
            lastGood={model.preview.lastGood}
            device={model.device}
            title={`Preview of ${design.name}`}
            label={revisionLabel(selected)}
            onBuildAgain={model.buildAgain}
        />
    );
}

export function WorkspaceDialogs({ model }: Part) {
    return (
        <>
            <PublishDialog design={model.design} version={model.publishing} live={model.live} onClose={() => model.publish(null)} />
            <NameDialog action={model.naming} onClose={() => model.name(null)} />
        </>
    );
}
