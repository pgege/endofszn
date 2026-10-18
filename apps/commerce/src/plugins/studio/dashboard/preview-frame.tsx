import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';

export type Device = 'phone' | 'desktop';

export interface PreviewSelection {
    source: string;
    editable?: boolean;
    tag: string;
    text: string;
}

export interface PreviewEvents {
    onReady?: (info: { tree: string; contentSchema: unknown }) => void;
    onRoute?: (path: string) => void;
    onErrors?: (errors: string[]) => void;
    onSelect?: (selection: PreviewSelection) => void;
    onContentEdit?: (edit: { field: string; value: string; done: boolean }) => void;
    onContentPick?: (pick: { field: string; kind: string }) => void;
    onContentSchema?: (schema: unknown) => void;
    onSession?: (state: string) => void;
}

export interface PreviewHandle {
    post: (type: string, data?: Record<string, unknown>) => void;
}

interface PreviewFrameProps {
    url: string;
    device: Device;
    title: string;
    editing: boolean;
    selecting: boolean;
    events: PreviewEvents;
}

export const PreviewFrame = forwardRef<PreviewHandle, PreviewFrameProps>(function PreviewFrame({ url, device, title, editing, selecting, events }, ref) {
    const frame = useRef<HTMLIFrameElement>(null);
    const handlers = useRef(events);
    handlers.current = events;
    const origin = useMemo(() => new URL(url).origin, [url]);
    const modes = useRef({ editing, selecting });
    modes.current = { editing, selecting };

    const post = useCallback(
        (type: string, data: Record<string, unknown> = {}) => frame.current?.contentWindow?.postMessage({ source: 'endofszn-studio', type, ...data }, origin),
        [origin],
    );
    useImperativeHandle(ref, () => ({ post }), [post]);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
            const data = event.data as { source?: string; type?: string } & Record<string, unknown>;
            if (data?.source !== 'endofszn-preview') return;
            const on = handlers.current;
            switch (data.type) {
                case 'ready':
                    post('edit-mode', { on: modes.current.editing });
                    post('select-mode', { on: modes.current.selecting });
                    on.onReady?.({ tree: String(data.tree ?? ''), contentSchema: data.contentSchema ?? null });
                    break;
                case 'route':
                    on.onRoute?.(`${String(data.pathname ?? '/')}${String(data.search ?? '')}`);
                    break;
                case 'errors':
                    on.onErrors?.((data.errors as string[]) ?? []);
                    break;
                case 'select':
                    on.onSelect?.({ source: String(data.at ?? ''), editable: data.editable as boolean | undefined, tag: String(data.tag ?? ''), text: String(data.text ?? '') });
                    break;
                case 'content-edit':
                    on.onContentEdit?.(data as unknown as { field: string; value: string; done: boolean });
                    break;
                case 'content-pick':
                    on.onContentPick?.(data as unknown as { field: string; kind: string });
                    break;
                case 'content-schema':
                    on.onContentSchema?.(data.schema ?? null);
                    break;
                case 'session':
                    on.onSession?.(String(data.state ?? ''));
                    break;
            }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [origin, post]);

    useEffect(() => post('edit-mode', { on: editing }), [editing, post]);
    useEffect(() => post('select-mode', { on: selecting }), [selecting, post]);

    return (
        <div className="flex h-full w-full items-start justify-center overflow-auto bg-muted/40 p-3">
            <iframe
                ref={frame}
                src={url}
                title={title}
                className={device === 'phone' ? 'h-[780px] max-h-full w-[390px] shrink-0 rounded-[28px] border bg-white shadow-sm' : 'h-full w-full rounded-md border bg-white'}
            />
        </div>
    );
});
