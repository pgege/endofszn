import { lookup } from 'node:dns/promises';
import { isPublicAddress } from '../../brand/services/public-fetch';

const known = new Map<string, boolean>();

/**
 * Whether every address a host name resolves to is public, for browsers that run inside our network (the local
 * provider): their requests are checked one by one, so a page can't reach our services through a name that resolves
 * to a private address. Answers are cached for the process.
 */
export async function isPublicHost(hostname: string): Promise<boolean> {
    const host = hostname.replace(/^\[|\]$/g, '');
    const cached = known.get(host);
    if (cached !== undefined) return cached;
    let result = false;
    if (!/^localhost$|\.(localhost|local|internal)$/i.test(host)) {
        const addresses = await lookup(host, { all: true }).catch(() => []);
        result = addresses.length > 0 && addresses.every(entry => isPublicAddress(entry.address));
    }
    if (known.size > 2000) known.clear();
    known.set(host, result);
    return result;
}
