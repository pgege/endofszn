import { Tooltip, TooltipContent, TooltipTrigger } from '@vendure/dashboard';
import type { ReactElement, ReactNode } from 'react';

/**
 * A label that shows on hover and keyboard focus, for controls that are only an icon (and for buttons whose effect
 * needs a sentence). Wraps one element, which keeps its own props; give icon buttons an aria-label too.
 */
export function Tip({ label, children }: { label: ReactNode; children: ReactElement }) {
    return (
        <Tooltip>
            <TooltipTrigger render={children} />
            <TooltipContent className="max-w-xs">{label}</TooltipContent>
        </Tooltip>
    );
}
