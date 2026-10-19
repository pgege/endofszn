import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';

export type Device = 'phone' | 'desktop';

export interface PreviewSelection {
    source: string;
    tag: string;
    text: string;
}

export interface PreviewEdit {
    at: string;
    tag: string;
    text: string;
    kind?: 'text' | 'picture';
}

export interface PreviewEvents {
    onEditText?: (edit: { at: string; before: string; after: string }) => void;
    onEditImage?: (edit: PreviewEdit & { src: string }) => void;
    onEditHint?: (edit: PreviewEdit) => void;
    onReady?: (info: { tree: string }) => void;
    onRoute?: (path: string) => void;
    onErrors?: (errors: string[]) => void;
    onSelect?: (selection: PreviewSelection) => void;
    onSession?: (state: string) => void;
}

export interface PreviewHandle {
    post: (type: string, data?: Record<string, unknown>) => void;
}

interface PreviewFrameProps {
    url: string;
    device: Device;
    title: string;
    selecting: boolean;
    editing?: boolean;
    events: PreviewEvents;
}

export const PreviewFrame = forwardRef<PreviewHandle, PreviewFrameProps>(function PreviewFrame({ url, device, title, selecting, editing = false, events }, ref) {
    const frame = useRef<HTMLIFrameElement>(null);
    const handlers = useRef(events);
    handlers.current = events;
    const origin = useMemo(() => new URL(url).origin, [url]);
    const selectingNow = useRef(selecting);
    selectingNow.current = selecting;
    const editingNow = useRef(editing);
    editingNow.current = editing;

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
                    post('select-mode', { on: selectingNow.current });
                    post('edit-mode', { on: editingNow.current });
                    on.onReady?.({ tree: String(data.tree ?? '') });
                    break;
                case 'route':
                    on.onRoute?.(`${String(data.pathname ?? '/')}${String(data.search ?? '')}`);
                    break;
                case 'errors':
                    on.onErrors?.((data.errors as string[]) ?? []);
                    break;
                case 'select':
                    on.onSelect?.({ source: String(data.at ?? ''), tag: String(data.tag ?? ''), text: String(data.text ?? '') });
                    break;
                case 'session':
                    on.onSession?.(String(data.state ?? ''));
                    break;
                case 'edit-text':
                    on.onEditText?.({ at: String(data.at ?? ''), before: String(data.before ?? ''), after: String(data.after ?? '') });
                    break;
                case 'edit-image':
                    on.onEditImage?.({ at: String(data.at ?? ''), src: String(data.src ?? ''), tag: String(data.tag ?? ''), text: String(data.text ?? '') });
                    break;
                case 'edit-hint':
                    on.onEditHint?.({ at: String(data.at ?? ''), tag: String(data.tag ?? ''), text: String(data.text ?? ''), kind: data.kind === 'picture' ? 'picture' : 'text' });
                    break;
            }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [origin, post]);

    useEffect(() => post('select-mode', { on: selecting }), [selecting, post]);
    useEffect(() => post('edit-mode', { on: editing }), [editing, post]);

    return (
        <div className={device === 'phone' ? 'flex h-full w-full items-start justify-center overflow-auto bg-muted/40 p-3' : 'h-full w-full'}>
            <iframe
                ref={frame}
                src={url}
                title={title}
                className={device === 'phone' ? 'h-[780px] max-h-full w-[390px] shrink-0 rounded-[28px] border bg-white shadow-sm' : 'block h-full w-full bg-white'}
            />
        </div>
    );
});
