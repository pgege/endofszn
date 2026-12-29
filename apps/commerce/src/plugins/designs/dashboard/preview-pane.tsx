import { Button } from '@vendure/dashboard';
import { ExternalLinkIcon, HourglassIcon, MonitorIcon, SmartphoneIcon } from 'lucide-react';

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

/** The storefront as shoppers would see it at one revision, or a note while its preview is still being built. */
export function PreviewPane({ url, device, title }: { url: string | null | undefined; device: Device; title: string }) {
    if (!url) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 bg-muted/30 p-6 text-center">
                <HourglassIcon className="size-6 text-muted-foreground" />
                <p className="text-sm font-medium">Preview is being built</p>
                <p className="max-w-sm text-sm text-muted-foreground">A preview appears here once it's ready. You can still look at the code and the checks.</p>
            </div>
        );
    }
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
