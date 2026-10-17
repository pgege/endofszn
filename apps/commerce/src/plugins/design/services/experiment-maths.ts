import { ID } from '@vendure/core';
import { createHash } from 'node:crypto';

export const DETECTABLE_LIFT = 0.2;
export const MAX_TEST_WEEKS = 8;
export const VISITOR_ID = /^[0-9a-f-]{36}$/i;

export type Verdict = 'collecting' | 'variant-better' | 'control-better' | 'no-clear-difference';

/** Visitors each version needs to tell a relative lift apart at 5% significance and 80% power. */
export function visitorsNeeded(baseline: number, lift = DETECTABLE_LIFT): number {
    const p1 = baseline;
    const p2 = Math.min(baseline * (1 + lift), 1);
    const z = 1.959964 + 0.841621;
    return Math.ceil((z * z * (p1 * (1 - p1) + p2 * (1 - p2))) / (p2 - p1) ** 2);
}

export function variantOf(experimentId: ID, visitorId: string): 'a' | 'b' {
    return createHash('sha256')
        .update(`${String(experimentId)}:${visitorId.toLowerCase()}`)
        .digest()[0] %
        2 ===
        0
        ? 'a'
        : 'b';
}

export function verdictOf(a: { visitors: number; buyers: number }, b: { visitors: number; buyers: number }, needed: number): Verdict {
    if (Math.min(a.visitors, b.visitors) < needed) return 'collecting';
    const pooled = (a.buyers + b.buyers) / (a.visitors + b.visitors);
    const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.visitors + 1 / b.visitors));
    if (!se) return 'no-clear-difference';
    const z = (b.buyers / b.visitors - a.buyers / a.visitors) / se;
    return z >= 1.959964 ? 'variant-better' : z <= -1.959964 ? 'control-better' : 'no-clear-difference';
}
