import { useEffect, useState } from 'react';

/**
 * A progress bar for work that doesn't report its steps (a preview build, the checks before going live): it fills
 * towards the usual duration, never past 90%, and the result replaces it the moment the work finishes. The elapsed
 * time can be shown with it.
 */
export function TimedProgress({ typicalSeconds, label, className, showTime }: { typicalSeconds: number; label: string; className?: string; showTime?: boolean }) {
    const [started] = useState(() => Date.now());
    const [now, setNow] = useState(started);
    useEffect(() => {
        const tick = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(tick);
    }, []);
    const seconds = (now - started) / 1000;
    const percent = 90 * (1 - Math.exp(-seconds / (typicalSeconds / 2)));
    return (
        <div className={className}>
            <div className="h-1.5 w-full bg-muted" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
                <div className="h-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
            </div>
            {showTime && <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">{Math.floor(seconds)}s</p>}
        </div>
    );
}
