import { createHash, timingSafeEqual } from 'node:crypto';

export function matchesInternalKey(key: string | undefined): boolean {
    const expected = process.env.COMMERCE_INTERNAL_KEY;
    if (!expected || !key) {
        return false;
    }
    const digest = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(key), digest(expected));
}
