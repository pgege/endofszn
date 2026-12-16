import { lookup } from 'node:dns/promises';
import { isPublicAddress } from '../../brand/services/public-fetch';

const TTL_MS = 5 * 60 * 1000;
const known = new Map<string, { public: boolean; at: number }>();

/**
 * Whether every address a host name resolves to is public, for browsers that run inside our network (the local
 * provider): their requests are checked one by one, so a page can't reach our services through a name that resolves
 * to a private address. Answers are kept for 5 minutes; failed lookups aren't kept.
 */
export async function isPublicHost(hostname: string): Promise<boolean> {
    const host = hostname.replace(/^\[|\]$/g, '');
    const cached = known.get(host);
    if (cached && Date.now() - cached.at < TTL_MS) return cached.public;
    if (/^localhost$|\.(localhost|local|internal)$/i.test(host)) return false;
    const addresses = await lookup(host, { all: true }).catch(() => null);
    // A failed lookup isn't remembered: a DNS blip mustn't block a site until commerce restarts.
    if (!addresses?.length) return false;
    const result = addresses.every(entry => isPublicAddress(entry.address));
    if (known.size > 2000) known.clear();
    known.set(host, { public: result, at: Date.now() });
    return result;
}
