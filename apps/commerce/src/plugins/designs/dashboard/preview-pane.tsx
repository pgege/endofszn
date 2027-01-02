import { Button } from '@vendure/dashboard';
import { ExternalLinkIcon, HourglassIcon, LoaderCircleIcon, type LucideIcon, MonitorIcon, SmartphoneIcon, TabletIcon, TriangleAlertIcon } from 'lucide-react';
import { useState } from 'react';
import type { DesignPreview } from './operations';
import { TimedProgress } from './progress';
import { Tip } from './tip';

export type Device = 'phone' | 'tablet' | 'desktop';

/** The screens a preview can be looked at on, at the sizes the assistant's pictures use (desktop fills the space). */
const DEVICES: Array<{ device: Device; label: string; tip: string; icon: LucideIcon; frame: string | null }> = [
    { device: 'phone', label: 'Phone', tip: 'See it on a phone (390 wide)', icon: SmartphoneIcon, frame: 'h-[844px] w-[390px] rounded-[28px]' },
    { device: 'tablet', label: 'Tablet', tip: 'See it on a tablet (834 wide)', icon: TabletIcon, frame: 'h-[1194px] w-[834px] rounded-[20px]' },
    { device: 'desktop', label: 'Desktop', tip: 'See it on a computer (the full width)', icon: MonitorIcon, frame: null },
];

export function DeviceToggle({ device, onChange }: { device: Device; onChange: (device: Device) => void }) {
    return (
        <div role="group" aria-label="Screen" className="flex items-center gap-0.5">
            {DEVICES.map(({ device: each, label, tip, icon: Icon }) => (
                <Tip key={each} label={tip}>
                    <Button variant={device === each ? 'secondary' : 'ghost'} size="icon-sm" aria-label={label} aria-pressed={device === each} onClick={() => onChange(each)}>
                        <Icon />
                    </Button>
                </Tip>
            ))}
        </div>
    );
}

export function OpenPreviewButton({ url }: { url: string | null | undefined }) {
    if (!url) return null;
    return (
        <Tip label="Open the preview in a new tab">
            <Button variant="ghost" size="icon-sm" aria-label="Open the preview in a new tab" onClick={() => window.open(url, '_blank', 'noopener')}>
                <ExternalLinkIcon />
            </Button>
        </Tip>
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
    label,
    onBuildAgain,
}: {
    preview: DesignPreview | null;
    lastGood: string | null;
    device: Device;
    title: string;
    /** Which revision this is ("Version 3"), so a loading or building state always says what it's for. */
    label: string;
    onBuildAgain?: () => void;
}) {
    const [showLastGood, setShowLastGood] = useState(false);
    if (preview?.status === 'ready' && preview.url) return <Frame key={preview.url} url={preview.url} device={device} title={title} label={label} />;
    if (preview?.status === 'failed' && !showLastGood) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 bg-muted/30 p-6 text-center">
                <TriangleAlertIcon className="size-6 text-destructive" />
                <p className="text-sm font-medium">The preview of {label.toLowerCase()} couldn't be built</p>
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
                {preview?.status !== 'failed' && <BuildProgress className="absolute inset-x-0 top-0 z-10" flush />}
                <Frame key={lastGood} url={lastGood} device={device} title={title} label={label} />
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
            <p className="text-sm font-medium">{preview ? `Building the preview of ${label.toLowerCase()}` : `Loading ${label.toLowerCase()}…`}</p>
            {preview && <BuildProgress className="w-72" showTime />}
            <p className="max-w-sm text-sm text-muted-foreground">Usually under a minute. It appears here by itself when it's ready; you can look at the code and the checks meanwhile.</p>
        </div>
    );
}

/** How long a preview usually takes to build: the bar fills towards this, then waits for the real finish. */
const TYPICAL_BUILD_SECONDS = 45;

function BuildProgress({ className, showTime, flush }: { className?: string; showTime?: boolean; flush?: boolean }) {
    return <TimedProgress typicalSeconds={TYPICAL_BUILD_SECONDS} label="Building the preview" className={className} showTime={showTime} flush={flush} />;
}

function Frame({ url, device, title, label }: { url: string; device: Device; title: string; label: string }) {
    // Keyed by the address: a new revision mounts a new frame, covered until its page has loaded.
    const [loaded, setLoaded] = useState(false);
    const frame = DEVICES.find(item => item.device === device)?.frame ?? null;
    return (
        <div className={frame ? 'relative flex h-full w-full items-start justify-center overflow-auto bg-muted/40 p-3' : 'relative h-full w-full'}>
            <iframe src={url} title={title} onLoad={() => setLoaded(true)} className={frame ? `${frame} max-h-full max-w-full shrink-0 border bg-white shadow-sm` : 'block h-full w-full bg-white'} />
            {!loaded && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-background/80 text-sm text-muted-foreground">
                    <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
                    Loading {label.toLowerCase()}…
                </div>
            )}
        </div>
    );
}
