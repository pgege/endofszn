import { Button } from '@vendure/dashboard';
import { ExternalLinkIcon, HourglassIcon, LoaderCircleIcon, MonitorIcon, SmartphoneIcon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DesignPreview } from './operations';

export type Device = 'phone' | 'desktop';

export function DeviceToggle({ device, onChange }: { device: Device; onChange: (device: Device) => void }) {
    return (
        <div role="group" aria-label="Device" className="flex items-center gap-0.5">
            <Button variant={device === 'desktop' ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Desktop" aria-pressed={device === 'desktop'} onClick={() => onChange('desktop')}>
                <MonitorIcon />
            </Button>
            <Button variant={device === 'phone' ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Phone" aria-pressed={device === 'phone'} onClick={() => onChange('phone')}>
                <SmartphoneIcon />
            </Button>
        </div>
    );
}

export function OpenPreviewButton({ url }: { url: string | null | undefined }) {
    if (!url) return null;
    return (
        <Button variant="ghost" size="icon-sm" aria-label="Open the preview in a new tab" title="Open in a new tab" onClick={() => window.open(url, '_blank', 'noopener')}>
            <ExternalLinkIcon />
        </Button>
    );
}

/**
 * The storefront as shoppers would see it at one revision. While it builds: the design's last good preview under
 * "Updating…", or a note when there's none yet; it swaps in by itself when the build finishes. When the build failed:
 * why, with the last good preview a click away and (for owners) Build again.
 */
export function PreviewPane({
    preview,
    lastGood,
    device,
    title,
    onBuildAgain,
}: {
    preview: DesignPreview | null;
    lastGood: string | null;
    device: Device;
    title: string;
    onBuildAgain?: () => void;
}) {
    const [showLastGood, setShowLastGood] = useState(false);
    if (preview?.status === 'ready' && preview.url) return <Frame url={preview.url} device={device} title={title} />;
    if (preview?.status === 'failed' && !showLastGood) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 bg-muted/30 p-6 text-center">
                <TriangleAlertIcon className="size-6 text-destructive" />
                <p className="text-sm font-medium">The preview couldn't be built</p>
                <p className="max-w-md text-sm text-muted-foreground">Usually a problem in the design's code: ask the assistant to fix it, or look at the code and the checks.</p>
                {preview.problem && <pre className="max-h-64 w-full max-w-2xl overflow-auto rounded-md border bg-background p-3 text-left text-xs whitespace-pre-wrap">{preview.problem}</pre>}
                <div className="flex gap-2">
                    {onBuildAgain && (
                        <Button size="sm" variant="outline" onClick={onBuildAgain}>
                            Build again
                        </Button>
                    )}
                    {lastGood && (
                        <Button size="sm" variant="ghost" onClick={() => setShowLastGood(true)}>
                            Show the last good preview
                        </Button>
                    )}
                </div>
            </div>
        );
    }
    if (lastGood) {
        return (
            <div className="relative h-full w-full">
                {preview?.status !== 'failed' && <BuildProgress className="absolute inset-x-0 top-0 z-10" />}
                <Frame url={lastGood} device={device} title={title} />
                <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1.5 rounded-full border bg-background/95 px-2.5 py-1 text-xs shadow-sm">
                    {preview?.status === 'failed' ? <TriangleAlertIcon className="size-3.5 text-destructive" /> : <LoaderCircleIcon className="size-3.5 animate-spin" />}
                    {preview?.status === 'failed' ? 'Last good preview (the newest build failed)' : 'Updating…'}
                </div>
            </div>
        );
    }
    return (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-muted/30 p-6 text-center">
            <HourglassIcon className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">{preview ? 'Building the preview' : 'Loading the preview'}</p>
            {preview && <BuildProgress className="w-72 overflow-hidden rounded-full" showTime />}
            <p className="max-w-sm text-sm text-muted-foreground">Usually under a minute. It appears here by itself when it's ready; you can look at the code and the checks meanwhile.</p>
        </div>
    );
}

/** How long a preview usually takes to build: the bar fills towards this, then waits for the real finish. */
const TYPICAL_BUILD_SECONDS = 45;

/**
 * A progress bar for a preview build. Builds don't report their steps, so it fills towards the typical build time
 * (never past 90%) and the preview replaces it the moment the build finishes; the elapsed time is shown with it.
 */
function BuildProgress({ className, showTime }: { className?: string; showTime?: boolean }) {
    const [started] = useState(() => Date.now());
    const [now, setNow] = useState(started);
    useEffect(() => {
        const tick = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(tick);
    }, []);
    const seconds = (now - started) / 1000;
    const percent = 90 * (1 - Math.exp(-seconds / (TYPICAL_BUILD_SECONDS / 2)));
    return (
        <div className={className}>
            <div className="h-1.5 w-full bg-muted" role="progressbar" aria-label="Building the preview" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
                <div className="h-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
            </div>
            {showTime && <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">{Math.floor(seconds)}s</p>}
        </div>
    );
}

function Frame({ url, device, title }: { url: string; device: Device; title: string }) {
    return (
        <div className={device === 'phone' ? 'flex h-full w-full items-start justify-center overflow-auto bg-muted/40 p-3' : 'h-full w-full'}>
            <iframe
                key={url}
                src={url}
                title={title}
                className={device === 'phone' ? 'h-[780px] max-h-full w-[390px] shrink-0 rounded-[28px] border bg-white shadow-sm' : 'block h-full w-full bg-white'}
            />
        </div>
    );
}
