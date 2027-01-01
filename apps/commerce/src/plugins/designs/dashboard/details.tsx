import { Button, useAuth } from '@vendure/dashboard';
import { MinusIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { checksTabLabel, type RevisionChecks } from './revision-checks';
import { Tip } from './tip';

/**
 * The details beside the preview (the draft or version, and its checks): open, minimised to one small control that still
 * says how the checks went, or closed out of the way. Each person's choice is remembered in this browser, so the page
 * opens the way they left it; `]` opens and minimises it.
 */
export type DetailsState = 'open' | 'minimised' | 'closed';
export type DetailsTab = 'about' | 'checks';

interface Saved {
    state: DetailsState;
    tab: DetailsTab;
}

export interface Details extends Saved {
    show: (tab?: DetailsTab) => void;
    minimise: () => void;
    close: () => void;
    /** The Checks button: shows the checks, or minimises them when they're what's showing. */
    toggleChecks: () => void;
}

const FIRST: Saved = { state: 'minimised', tab: 'about' };

export function useDetails(): Details {
    const { user } = useAuth();
    const key = `endofszn.designs.details.${user?.id ?? 'anyone'}`;
    const [saved, setSaved] = useState(() => read(key));
    const update = useCallback((change: (current: Saved) => Partial<Saved>) => setSaved(current => write(key, { ...current, ...change(current) })), [key]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (event.key !== ']' || event.metaKey || event.ctrlKey || event.altKey || target?.closest('input, textarea, select, [contenteditable="true"], .monaco-editor')) return;
            update(current => ({ state: current.state === 'open' ? 'minimised' : 'open' }));
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [update]);

    return {
        ...saved,
        show: tab => update(() => ({ state: 'open', ...(tab ? { tab } : {}) })),
        minimise: () => update(() => ({ state: 'minimised' })),
        close: () => update(() => ({ state: 'closed' })),
        toggleChecks: () => update(current => (current.state === 'open' && current.tab === 'checks' ? { state: 'minimised' } : { state: 'open', tab: 'checks' })),
    };
}

function read(key: string): Saved {
    try {
        const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Saved> | null;
        const state = value?.state === 'open' || value?.state === 'closed' || value?.state === 'minimised' ? value.state : FIRST.state;
        return { state, tab: value?.tab === 'checks' ? 'checks' : 'about' };
    } catch {
        return FIRST;
    }
}

function write(key: string, saved: Saved): Saved {
    try {
        localStorage.setItem(key, JSON.stringify(saved));
    } catch {
        // Private windows: it's remembered until the page reloads.
    }
    return saved;
}

/** The tabs (Draft or Version, and Checks with how they went) with minimise and close, atop the details. */
export function DetailsHeader({ details, aboutLabel, checks }: { details: Details; aboutLabel: string; checks: RevisionChecks }) {
    const tab = (id: DetailsTab, label: string, badge: string | null) => (
        <button
            type="button"
            role="tab"
            aria-selected={details.tab === id}
            onClick={() => details.show(id)}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-sm transition-colors ${details.tab === id ? 'border-foreground font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
        >
            {label}
            {badge && <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">{badge}</span>}
        </button>
    );
    return (
        <div className="flex items-center gap-1 border-b pr-1.5 pl-2">
            <div role="tablist" aria-label="Details" className="flex min-w-0 items-center">
                {tab('about', aboutLabel, null)}
                {tab('checks', 'Checks', checksTabLabel(checks))}
            </div>
            <span className="flex-1" />
            <Tip
                label={
                    <>
                        Minimise into the bar below <kbd className="ms-1 font-mono">]</kbd>
                    </>
                }
            >
                <Button variant="ghost" size="icon-sm" aria-label="Minimise" onClick={details.minimise}>
                    <MinusIcon />
                </Button>
            </Tip>
            <Tip label="Close: the Checks button at the top brings it back">
                <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={details.close}>
                    <XIcon />
                </Button>
            </Tip>
        </div>
    );
}
