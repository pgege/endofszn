import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

/** The real sizes storefronts are shown at: a phone, and a laptop-sized desktop (not half a screen's tablet layout). */
export const VIEWPORTS = {
    phone: { width: 390, height: 844 },
    desktop: { width: 1280, height: 800 },
} as const;

export type Viewport = keyof typeof VIEWPORTS;

/**
 * A device-sized stage scaled to fit its box: children are laid out at the device's real width and height (iframes
 * stacked on each other, for comparing), then shrunk with a transform, never enlarged. `overlay` is drawn on top at
 * screen size, covering the stage.
 */
export function ScaledFrame({ viewport, children, label, overlay }: { viewport: Viewport; children: ReactNode; label?: ReactNode; overlay?: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState(1);
    const { width, height } = VIEWPORTS[viewport];

    useLayoutEffect(() => {
        const element = box.current;
        if (!element) return;
        const fit = () => setScale(Math.min(element.clientWidth / width, element.clientHeight / height, 1));
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(element);
        return () => observer.disconnect();
    }, [width, height]);

    return (
        <div className="flex h-full min-h-0 min-w-0 flex-col">
            {label && <div className="shrink-0 px-2 pb-1 text-center text-xs text-muted-foreground">{label}</div>}
            <div ref={box} className="relative flex min-h-0 flex-1 items-start justify-center overflow-hidden">
                <div style={{ width: width * scale, height: height * scale }} className="relative shrink-0">
                    <div
                        className={`absolute left-0 top-0 overflow-hidden border bg-white shadow-sm ${viewport === 'phone' ? 'rounded-[28px]' : 'rounded-md'}`}
                        style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }}
                    >
                        {children}
                    </div>
                    {/* At screen size, over the shrunk storefront: controls that must stay easy to grab. */}
                    {overlay}
                </div>
            </div>
        </div>
    );
}
