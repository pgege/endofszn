import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, useAuth, useChannel, usePermissions } from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { type Check, designActionDocument, designActionKey, type DesignPreview, designPreviewDocument, designPreviewKey, designsKey, draftInfoDocument } from './operations';

/** An open draft as git sees it: the version it started from, whether it has work yet, and whether it's being checked. */
export interface DraftInfo {
    startedFrom: number | null;
    changed: boolean;
    checking: boolean;
}

/** Each open change request of a design, by number. */
export function useDraftInfo(design: string): Map<number, DraftInfo> {
    const { data } = useQuery({
        queryKey: [...designsKey, 'draft-info', design],
        queryFn: () => api.query(draftInfoDocument, { artifactId: design }),
    });
    return new Map((data?.designChangeRequests ?? []).map(cr => [cr.number, { startedFrom: cr.startedFrom ?? null, changed: cr.changed !== false, checking: cr.checking === true }]));
}

/** A background design action as a page follows it. */
export type ActionState<T> = { status: 'idle' } | { status: 'running'; startedAt: number } | { status: 'done'; result: T } | { status: 'failed'; problem: string };

/**
 * Starts a background design action (merge, publish, checks) and follows it to its result: the start answers at once,
 * and the store's live stream (design.updated, which refreshes every designs query) says when to ask for the result.
 * `start` takes the mutation that starts it and returns its id; `reset` forgets it.
 */
export function useDesignAction<T>() {
    const [action, setAction] = useState<{ id: string; startedAt: number } | null>(null);
    const [startError, setStartError] = useState<string | null>(null);
    const { data } = useQuery({
        queryKey: designActionKey(action?.id ?? ''),
        enabled: !!action,
        queryFn: () => api.query(designActionDocument, { id: action!.id }),
    });
    const record = data?.designAction;
    let state: ActionState<T> = { status: 'idle' };
    if (startError) state = { status: 'failed', problem: startError };
    else if (action) {
        if (record?.status === 'done') state = { status: 'done', result: JSON.parse(record.result ?? 'null') as T };
        else if (record?.status === 'failed') state = { status: 'failed', problem: record.problem ?? 'It failed. Try again.' };
        else if (data && !record) state = { status: 'failed', problem: 'It was lost. Look at the design, then try again if needed.' };
        else state = { status: 'running', startedAt: action.startedAt };
    }
    const start = async (begin: () => Promise<string>) => {
        setStartError(null);
        setAction(null);
        try {
            setAction({ id: await begin(), startedAt: Date.now() });
        } catch (error) {
            setStartError(error instanceof Error ? error.message : String(error));
        }
    };
    const reset = () => {
        setAction(null);
        setStartError(null);
    };
    return { state, start, reset, running: state.status === 'running' };
}

const DEFAULT_CHANNEL_CODE = '__default_channel__';

/** What the page shows: a version on main, or a change request's latest push. */
export type Revision = { kind: 'version'; number: number } | { kind: 'cr'; number: number };

/** The git revision for the API: `v<n>` or `cr/<n>`. */
export const revisionRef = (revision: Revision) => (revision.kind === 'version' ? `v${revision.number}` : `cr/${revision.number}`);

/** Reads `v3`, `cr/2` (as written in the URL) back into a revision. */
export function parseRevision(value: unknown): Revision | null {
    const text = typeof value === 'string' ? value : '';
    const version = text.match(/^v(\d+)$/);
    if (version) return { kind: 'version', number: Number(version[1]) };
    const cr = text.match(/^cr\/(\d+)$/);
    return cr ? { kind: 'cr', number: Number(cr[1]) } : null;
}

/** How the dashboard names a revision: merchants see drafts and versions (change requests are the API's and git's word). */
export const revisionLabel = (revision: Revision) => (revision.kind === 'version' ? `Version ${revision.number}` : `Draft ${revision.number}`);

export const sameRevision = (a: Revision | null, b: Revision | null) => !!a && !!b && a.kind === b.kind && a.number === b.number;

/** Checks rolled up for a badge: none ran, all passed, something failed, or a checker didn't run. */
export type CheckState = 'none' | 'passed' | 'failed' | 'couldnt';

export function checkState(checks: Array<Pick<Check, 'status'>>): CheckState {
    if (!checks.length) return 'none';
    if (checks.some(check => check.status === 'failed')) return 'failed';
    if (checks.some(check => check.status === 'couldnt')) return 'couldnt';
    return 'passed';
}

/** Failed or unrun checks that stop the step they belong to. */
export const blocking = (checks: Check[]) => checks.filter(check => check.blocks && check.status !== 'passed');

export const checkName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function timeAgo(value: string): string {
    const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.round(hours / 24);
    return days < 30 ? `${days} day${days === 1 ? '' : 's'} ago` : formatDate(value);
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The signed-in person's name as the designs service records it (authors, who opened a change request). */
export function useMyName(): string {
    const { user } = useAuth();
    return user ? `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.emailAddress : '';
}

/** Owners (ManageStore) change, merge and publish; staff only look. */
export function useCanEdit(): boolean {
    return usePermissions().hasPermissions(['ManageStore']);
}

export function useInStore(): boolean {
    const { activeChannel } = useChannel();
    return !!activeChannel && activeChannel.code !== DEFAULT_CHANNEL_CODE;
}

/**
 * A revision's preview: asked once, and again whenever the store's live stream reports a design update (a change, or a
 * finished build), since that refreshes every designs query. `lastGood` is this same revision's previous ready preview
 * (a change request's earlier push), shown under "Updating…" while its newer push builds. It never crosses revisions:
 * switching to another version shows that version loading, never the previous one's design under its label.
 */
export function useDesignPreview(design: string, revision: Revision | null, enabled = true): { preview: DesignPreview | null; lastGood: string | null } {
    const ref = revision ? revisionRef(revision) : '';
    const { data } = useQuery({
        queryKey: designPreviewKey(design, ref),
        enabled: enabled && !!ref,
        queryFn: () => api.query(designPreviewDocument, { design, revision: ref }),
    });
    const preview = (enabled && data?.designPreview) || null;
    const shownFor = `${design}\n${ref}`;
    const [lastGood, setLastGood] = useState<{ shownFor: string; url: string } | null>(null);
    useEffect(() => {
        if (preview?.status === 'ready' && preview.url) setLastGood({ shownFor, url: preview.url });
    }, [shownFor, preview?.status, preview?.url]);
    return { preview, lastGood: lastGood?.shownFor === shownFor ? lastGood.url : null };
}

/** Refreshes every designs query when commerce reports a design change on the live stream (`design.updated`). */
export interface DesignLiveEvent {
    design?: string;
    change?: string;
    version?: number | null;
    changeRequest?: number | null;
    byAssistant?: boolean;
}

export function useDesignsLive(onEvent?: (event: DesignLiveEvent) => void) {
    const queryClient = useQueryClient();
    useEffect(() => {
        const listener = (event: Event) => {
            const detail = (event as CustomEvent<{ type: string; data: DesignLiveEvent }>).detail;
            if (detail?.type !== 'design.updated') return;
            void queryClient.invalidateQueries({ queryKey: designsKey });
            onEvent?.(detail.data);
        };
        window.addEventListener('endofszn:live', listener);
        return () => window.removeEventListener('endofszn:live', listener);
    }, [queryClient, onEvent]);
}
