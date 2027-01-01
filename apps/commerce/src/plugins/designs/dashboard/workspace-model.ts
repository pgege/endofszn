import { useQueryClient } from '@tanstack/react-query';
import { api, useNavigate, useRouterState } from '@vendure/dashboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAssistant } from '../../assistant/dashboard/assistant-provider';
import { type DesignLiveEvent, type DraftInfo, parseRevision, type Revision, revisionRef, useCanEdit, useDesignPreview, useDesignsLive, useDraftInfo, useMyName } from './common';
import { type Details, useDetails } from './details';
import { type DraftActions, useDraftActions } from './draft-details';
import type { NameAction } from './name-dialog';
import { buildDesignPreviewAgainDocument, type ChangeRequest, type Design, type DesignPreview, type DesignVersion, designsKey, type LiveVersion } from './operations';
import type { Device } from './preview-pane';
import { type RevisionChecks, useRevisionChecks } from './revision-checks';

export type View = 'preview' | 'code' | 'compare';

/** The page's address: which revision, which view, and what to compare. */
interface WorkspaceSearch {
    at?: string;
    view?: View;
    from?: string;
    to?: string;
}

/**
 * Everything the design page shows and can do: the selected revision and view, the preview, the details and checks,
 * merging, publishing and naming. The layout (`layout-floating.tsx`) only arranges it.
 */
export interface WorkspaceModel {
    design: Design;
    live: LiveVersion | null;
    /** The version of this design that's live, if one is. */
    liveHere: number | null;
    canEdit: boolean;
    selected: Revision;
    /** The selected draft, or the selected version. */
    cr: ChangeRequest | undefined;
    version: DesignVersion | undefined;
    latest: DesignVersion | undefined;
    /** The person's own open draft, offered from a version ("continue where you left off"). */
    mine: ChangeRequest | undefined;
    draft: DraftInfo | undefined;
    view: View;
    device: Device;
    setDevice: (device: Device) => void;
    preview: { preview: DesignPreview | null; lastGood: string | null };
    compare: { from: Revision; to: Revision };
    /** Whether the selected revision can be edited in Code (an open draft, or the latest version, for owners). */
    editable: boolean;
    reveal: { path: string; at: number } | null;
    details: Details;
    checks: RevisionChecks;
    draftActions: DraftActions;
    publishing: number | null;
    naming: NameAction | null;
    select: (revision: Revision, view?: View) => void;
    showView: (view: View) => void;
    setCompare: (from: Revision, to: Revision) => void;
    openFile: (path: string) => void;
    onSaved: (number: number, opened: boolean) => void;
    publish: (version: number | null) => void;
    name: (action: NameAction | null) => void;
    buildAgain: (() => void) | undefined;
}

export function useWorkspaceModel(design: Design, live: LiveVersion | null): WorkspaceModel {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const canEdit = useCanEdit();
    const myName = useMyName();
    const search = useRouterState({ select: state => state.location.search }) as unknown as WorkspaceSearch;
    const [device, setDevice] = useState<Device>('desktop');
    const [publishing, publish] = useState<number | null>(null);
    const [naming, name] = useState<NameAction | null>(null);
    const [reveal, setReveal] = useState<{ path: string; at: number } | null>(null);
    const details = useDetails();
    const drafts = useDraftInfo(design.id);

    const latest = design.versions[0];
    const liveHere = live?.artifact.id === design.id ? live.version : null;
    const crOf = (number: number) => design.changeRequests.find(cr => cr.number === number);
    const fromUrl = parseRevision(search.at);
    const selected: Revision =
        fromUrl && (fromUrl.kind === 'cr' ? crOf(fromUrl.number) : design.versions.some(version => version.number === fromUrl.number))
            ? fromUrl
            : { kind: 'version', number: latest?.number ?? 1 };
    const view: View = search.view === 'code' && canEdit ? 'code' : search.view === 'compare' ? 'compare' : 'preview';
    const cr = selected.kind === 'cr' ? crOf(selected.number) : undefined;
    const version = selected.kind === 'version' ? design.versions.find(item => item.number === selected.number) : undefined;
    const draft = cr ? drafts.get(cr.number) : undefined;

    const go = useCallback((next: WorkspaceSearch) => void navigate({ to: `/designs/${design.id}`, search: next } as never), [navigate, design.id]);
    const select = (revision: Revision, nextView: View = view === 'compare' ? 'preview' : view) => go({ at: revisionRef(revision), view: nextView === 'preview' ? undefined : nextView });

    // Compare starts from what's live; when that's what's selected, from the version before it.
    const previous = selected.kind === 'version' ? design.versions.find(item => item.number < selected.number) : undefined;
    const compareFrom: Revision =
        parseRevision(search.from) ??
        (liveHere && !(selected.kind === 'version' && selected.number === liveHere) ? { kind: 'version', number: liveHere } : previous ? { kind: 'version', number: previous.number } : selected);
    const compareTo = parseRevision(search.to) ?? selected;
    const setCompare = (from: Revision, to: Revision) => go({ at: search.at, view: 'compare', from: revisionRef(from), to: revisionRef(to) });
    const showView = (next: View) => (next === 'compare' ? setCompare(compareFrom, compareTo) : select(selected, next));

    // The assistant knows which design and which version or change request the person is looking at.
    const assistant = useAssistant();
    const shownRevision = revisionRef(selected);
    useEffect(() => {
        assistant.share({ design: { id: design.id, name: design.name }, path: '/', device, selection: null, revision: shownRevision });
        return () => assistant.share(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- share is stable; re-share when what's on screen changes
    }, [design.id, design.name, device, shownRevision]);

    // When the assistant opens or pushes to a change request on this design, the page follows it (unless the person
    // is editing code, which a jump would interrupt).
    const following = useRef(view);
    following.current = view;
    useDesignsLive(
        useCallback(
            (event: DesignLiveEvent) => {
                if (event.design !== design.id || !event.byAssistant || !event.changeRequest || following.current === 'code') return;
                if (event.change === 'change-request-opened' || event.change === 'pushed' || event.change === 'saved') go({ at: `cr/${event.changeRequest}` });
            },
            [design.id, go],
        ),
    );

    const checks = useRevisionChecks(design, selected, cr, draft, canEdit);
    const draftActions = useDraftActions(design, cr, draft, number => select({ kind: 'version', number }, 'preview'));
    const preview = useDesignPreview(design.id, selected, view === 'preview');

    return {
        design,
        live,
        liveHere,
        canEdit,
        selected,
        cr,
        version,
        latest,
        mine: design.changeRequests.find(item => item.status === 'open' && item.openedBy === myName),
        draft,
        view,
        device,
        setDevice,
        preview,
        compare: { from: compareFrom, to: compareTo },
        editable: canEdit && (selected.kind === 'cr' ? cr?.status === 'open' : selected.number === latest?.number),
        reveal,
        details,
        checks,
        draftActions,
        publishing,
        naming,
        select,
        showView,
        setCompare,
        openFile: path => {
            setReveal({ path, at: Date.now() });
            select(selected, 'code');
        },
        onSaved: (number, opened) => opened && select({ kind: 'cr', number }, 'code'),
        publish,
        name,
        buildAgain: canEdit
            ? () => void api.mutate(buildDesignPreviewAgainDocument, { design: design.id, revision: revisionRef(selected) }).then(() => queryClient.invalidateQueries({ queryKey: designsKey }))
            : undefined,
    };
}
