import type { ReactNode } from 'react';
import { DetailsHeader } from './details';
import { ChecksButton } from './revision-checks';
import { Tip } from './tip';
import type { WorkspaceModel } from './workspace-model';
import {
    aboutLabel,
    BackToDesigns,
    ContinueDraft,
    DesignMenu,
    DetailsBody,
    EditWithAssistant,
    PreviewTools,
    PrimaryAction,
    RevisionPicker,
    revisionSummary,
    ViewSwitch,
    WorkspaceDialogs,
    WorkspaceMain,
} from './workspace-parts';

/** A group of controls floating on the canvas. */
function Float({ children, className }: { children: ReactNode; className?: string }) {
    return <div className={`flex max-w-full min-w-0 items-center gap-1 rounded-xl border bg-background/95 p-1 shadow-sm backdrop-blur ${className ?? ''}`}>{children}</div>;
}

/**
 * The design page: the design on a canvas with its controls floating around it: where you are on the left, how you
 * look at it in the middle, what you can do on the right (editing with the assistant first). A capsule at the bottom
 * says what's shown and how its checks went; it opens the details as a sheet, which minimises back into the capsule or
 * closes (then the Checks button comes back up top). Every icon is named on hover.
 */
export function FloatingLayout({ model }: { model: WorkspaceModel }) {
    const { details, checks } = model;
    const hasDetails = model.view !== 'compare';
    const checksOpen = details.state === 'open' && details.tab === 'checks';
    const aboutOpen = details.state === 'open' && details.tab === 'about';
    return (
        <div className="flex h-full min-h-0 flex-col gap-2 bg-muted/60 p-2">
            {/* Three columns keep the middle group centred; the actions always get their width (the design's name gives
                way first), and a narrow page (the assistant docked beside it) wraps them. */}
            <div className="@container">
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-2 @max-3xl:flex @max-3xl:flex-wrap">
                    <Float className="justify-self-start">
                        <BackToDesigns />
                        <h1 className="min-w-0 truncate px-1 font-semibold" title={model.design.name}>
                            {model.design.name}
                        </h1>
                        <RevisionPicker model={model} />
                    </Float>
                    <Float>
                        <ViewSwitch model={model} />
                        <PreviewTools model={model} />
                    </Float>
                    <Float className="justify-self-end">
                        {hasDetails && details.state === 'closed' && <ChecksButton checks={checks} onClick={details.toggleChecks} expanded={false} short />}
                        <EditWithAssistant />
                        <PrimaryAction model={model} />
                        <DesignMenu model={model} />
                    </Float>
                </div>
            </div>

            <main className="relative min-h-0 flex-1 overflow-hidden rounded-xl border bg-background shadow-sm">
                <WorkspaceMain model={model} />
                {hasDetails && details.state === 'open' && (
                    <section
                        aria-label="Details"
                        className="absolute bottom-16 left-1/2 flex max-h-[calc(100%-5.5rem)] w-[min(36rem,calc(100%-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
                    >
                        <DetailsHeader details={details} aboutLabel={aboutLabel(model)} checks={checks} />
                        <div className="min-h-0 overflow-auto p-4">
                            <DetailsBody model={model} />
                        </div>
                    </section>
                )}
                {hasDetails && details.state !== 'closed' && (
                    <div className="absolute bottom-3 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-full border bg-background/95 p-1 shadow-lg backdrop-blur">
                        <ChecksButton checks={checks} onClick={details.toggleChecks} expanded={checksOpen} />
                        <Tip label={aboutOpen ? 'Hide the details' : `Show the ${aboutLabel(model).toLowerCase()}'s details: what it is, what it changes${model.cr ? ', and merging it' : ''}`}>
                            <button
                                type="button"
                                className="truncate rounded-full px-2.5 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                aria-expanded={aboutOpen}
                                onClick={() => (aboutOpen ? details.minimise() : details.show('about'))}
                            >
                                {revisionSummary(model)}
                            </button>
                        </Tip>
                        <ContinueDraft model={model} />
                    </div>
                )}
            </main>

            <WorkspaceDialogs model={model} />
        </div>
    );
}
