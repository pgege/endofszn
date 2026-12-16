import { lookup, LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, LookupFunction } from 'node:net';

export class PublicFetchError extends Error {}

export interface PublicResponse {
    url: string;
    contentType: string;
    body: Buffer;
}

// Separate lists: Node checks an IPv4 address against IPv6 rules too, through IPv4-mapped addresses, so one list with
// ::ffff:0:0/96 in it refused every IPv4 address.
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [address, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
] as const) {
    BLOCKED_V4.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
    ['::', 127],
    ['64:ff9b::', 96],
    ['100::', 64],
    ['2001:db8::', 32],
    ['fc00::', 7],
    ['fe80::', 10],
    ['ff00::', 8],
] as const) {
    BLOCKED_V6.addSubnet(address, prefix, 'ipv6');
}

/** An IPv4 address written as IPv6 (::ffff:1.2.3.4 or ::ffff:102:304), as IPv4; otherwise null. */
function mappedIpv4(address: string): string | null {
    const dotted = address.match(/^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (dotted) return dotted[1];
    const hex = address.match(/^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (!hex) return null;
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function isPublicAddress(address: string): boolean {
    const family = isIP(address);
    if (family === 4) return !BLOCKED_V4.check(address, 'ipv4');
    if (family !== 6) return false;
    const ipv4 = mappedIpv4(address);
    return ipv4 ? isPublicAddress(ipv4) : !BLOCKED_V6.check(address, 'ipv6');
}

const notPublic = (hostname: string) => new PublicFetchError(`${hostname} isn't a public website`);

const publicLookup = ((hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    lookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
        if (error) return callback(error, options.all ? [] : '', 0);
        if (!addresses.length || addresses.some(entry => !isPublicAddress(entry.address))) {
            return callback(notPublic(hostname), options.all ? [] : '', 0);
        }
        return options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
    });
}) as unknown as LookupFunction;

export function checkedUrl(input: string): URL {
    let url: URL;
    try {
        url = new URL(input.trim());
    } catch {
        throw new PublicFetchError('Use a full web address, such as https://example.com');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new PublicFetchError('Only http and https addresses can be read');
    }
    if (url.username || url.password || (url.port && url.port !== '80' && url.port !== '443')) {
        throw new PublicFetchError('Use a plain web address on the standard port');
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (/^localhost$|\.(localhost|local|internal)$/i.test(host) || (isIP(host) && !isPublicAddress(host))) {
        throw notPublic(url.hostname);
    }
    return url;
}

function getOnce(url: URL, accept: string, maxBytes: number, timeoutMs: number): Promise<PublicResponse | { redirect: string }> {
    return new Promise((resolve, reject) => {
        const client = url.protocol === 'https:' ? https : http;
        const request = client.get(
            url,
            { lookup: publicLookup, timeout: timeoutMs, headers: { accept, 'user-agent': 'EndofSzn brand kit reader' } },
            response => {
                const status = response.statusCode ?? 0;
                if (status >= 300 && status < 400 && response.headers.location) {
                    response.resume();
                    return resolve({ redirect: new URL(response.headers.location, url).toString() });
                }
                if (status !== 200) {
                    response.resume();
                    return reject(new PublicFetchError(`The website answered with status ${status}`));
                }
                if (Number(response.headers['content-length'] ?? 0) > maxBytes) {
                    response.destroy();
                    return reject(new PublicFetchError('That file is too large to read'));
                }
                const chunks: Buffer[] = [];
                let size = 0;
                response.on('data', (chunk: Buffer) => {
                    size += chunk.length;
                    if (size > maxBytes) {
                        response.destroy();
                        reject(new PublicFetchError('That file is too large to read'));
                    } else {
                        chunks.push(chunk);
                    }
                });
                response.on('end', () => resolve({ url: url.toString(), contentType: String(response.headers['content-type'] ?? ''), body: Buffer.concat(chunks) }));
                response.on('error', reject);
            },
        );
        const deadline = setTimeout(() => request.destroy(new PublicFetchError('The website took too long to answer')), timeoutMs);
        request.on('close', () => clearTimeout(deadline));
        request.on('timeout', () => request.destroy(new PublicFetchError('The website took too long to answer')));
        request.on('error', error => reject(error instanceof PublicFetchError ? error : new PublicFetchError("The website couldn't be reached")));
    });
}

export async function fetchPublic(input: string, options: { accept: string; maxBytes: number; timeoutMs?: number }): Promise<PublicResponse> {
    let url = checkedUrl(input);
    for (let hop = 0; hop <= 3; hop++) {
        const response = await getOnce(url, options.accept, options.maxBytes, options.timeoutMs ?? 5000);
        if (!('redirect' in response)) {
            return response;
        }
        url = checkedUrl(response.redirect);
    }
    throw new PublicFetchError('That website redirects too many times');
}
