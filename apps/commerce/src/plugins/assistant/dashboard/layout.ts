import { api, getSettingsStoreValueDocument, setSettingsStoreValueDocument } from '@vendure/dashboard';
import { useEffect, useRef, useState } from 'react';

export type AssistantMode = 'floating' | 'dock-left' | 'dock-right' | 'full';

export interface AssistantRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface AssistantLayout {
    open: boolean;
    mode: AssistantMode;
    previous: Exclude<AssistantMode, 'full'>;
    floating: AssistantRect;
    dockWidth: number;
}

export const LAYOUT_KEY = 'endofszn.assistantLayout';
export const MIN_WIDTH = 320;
export const MIN_HEIGHT = 360;
export const SMALL_SCREEN = '(max-width: 767px)';
const MODES: AssistantMode[] = ['floating', 'dock-left', 'dock-right', 'full'];
const SNAP_EDGE = 24;

export function viewportRect(): AssistantRect {
    return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
}

export function maxDockWidth(): number {
    return Math.max(MIN_WIDTH, Math.floor(window.innerWidth / 2));
}

export function clampFloating(rect: AssistantRect): AssistantRect {
    const width = Math.min(Math.max(rect.width, MIN_WIDTH), window.innerWidth);
    const height = Math.min(Math.max(rect.height, MIN_HEIGHT), window.innerHeight);
    return {
        width,
        height,
        x: Math.min(Math.max(rect.x, 0), window.innerWidth - width),
        y: Math.min(Math.max(rect.y, 0), window.innerHeight - height),
    };
}

export function clampDockWidth(width: number): number {
    return Math.round(Math.min(Math.max(width, MIN_WIDTH), maxDockWidth()));
}

export function defaultLayout(): AssistantLayout {
    const width = Math.min(420, window.innerWidth - 32);
    const height = Math.min(640, window.innerHeight - 96);
    return {
        open: false,
        mode: 'floating',
        previous: 'floating',
        floating: clampFloating({ x: window.innerWidth - width - 24, y: window.innerHeight - height - 24, width, height }),
        dockWidth: 400,
    };
}

function isRect(value: unknown): value is AssistantRect {
    return !!value && ['x', 'y', 'width', 'height'].every(key => typeof (value as Record<string, unknown>)[key] === 'number');
}

export function readLayout(value: unknown): AssistantLayout {
    const fallback = defaultLayout();
    if (!value || typeof value !== 'object') {
        return fallback;
    }
    const saved = value as Partial<AssistantLayout>;
    const mode = MODES.includes(saved.mode as AssistantMode) ? (saved.mode as AssistantMode) : fallback.mode;
    const previous = saved.previous && saved.previous !== ('full' as string) && MODES.includes(saved.previous) ? saved.previous : 'floating';
    return {
        open: saved.open === true,
        mode,
        previous,
        floating: isRect(saved.floating) ? clampFloating(saved.floating) : fallback.floating,
        dockWidth: typeof saved.dockWidth === 'number' ? clampDockWidth(saved.dockWidth) : fallback.dockWidth,
    };
}

export function snapTarget(clientX: number, clientY: number, area: AssistantRect): AssistantMode | null {
    if (clientY <= area.y + 8) return 'full';
    if (clientX <= area.x + SNAP_EDGE) return 'dock-left';
    if (clientX >= area.x + area.width - SNAP_EDGE) return 'dock-right';
    return null;
}

export function modeRect(mode: AssistantMode, layout: AssistantLayout, area: AssistantRect): AssistantRect {
    if (mode === 'full') return area;
    if (mode === 'dock-left') return { x: area.x, y: area.y, width: Math.min(layout.dockWidth, maxDockWidth()), height: area.height };
    if (mode === 'dock-right') {
        const width = Math.min(layout.dockWidth, maxDockWidth());
        return { x: area.x + area.width - width, y: area.y, width, height: area.height };
    }
    return clampFloating(layout.floating);
}

export function useSavedLayout(enabled: boolean) {
    const [layout, setLayout] = useState<AssistantLayout | null>(null);
    const loaded = useRef(false);

    useEffect(() => {
        if (!enabled || layout) return;
        let cancelled = false;
        api.query(getSettingsStoreValueDocument, { key: LAYOUT_KEY })
            .then(result => !cancelled && setLayout(readLayout(result.getSettingsStoreValue)))
            .catch(() => !cancelled && setLayout(defaultLayout()));
        return () => {
            cancelled = true;
        };
    }, [enabled, layout]);

    useEffect(() => {
        if (!layout) return;
        if (!loaded.current) {
            loaded.current = true;
            return;
        }
        const timer = window.setTimeout(() => {
            void api.mutate(setSettingsStoreValueDocument, { input: { key: LAYOUT_KEY, value: layout } }).catch(() => undefined);
        }, 600);
        return () => window.clearTimeout(timer);
    }, [layout]);

    return { layout, setLayout };
}

export function useAreaRect(remeasureKey: string): AssistantRect {
    const [rect, setRect] = useState<AssistantRect>(() => viewportRect());

    useEffect(() => {
        const inset = document.querySelector('[data-slot="sidebar-inset"]');
        const measure = () => {
            const box = inset?.getBoundingClientRect();
            setRect(box && box.width > 0 ? { x: box.left, y: box.top, width: box.width, height: box.height } : viewportRect());
        };
        measure();
        const observer = new ResizeObserver(measure);
        if (inset) observer.observe(inset);
        window.addEventListener('resize', measure);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [remeasureKey]);

    return rect;
}

export function useMediaQuery(query: string): boolean {
    const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
    useEffect(() => {
        const list = window.matchMedia(query);
        const update = () => setMatches(list.matches);
        update();
        list.addEventListener('change', update);
        return () => list.removeEventListener('change', update);
    }, [query]);
    return matches;
}
