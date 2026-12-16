import { createServer } from 'node:net';
import { Browser, chromium } from 'playwright-core';
import { BrowserProvider, StartedBrowser, Viewport } from './browser-provider';

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

/**
 * Playwright's Chromium on this machine, for local work and tests. It runs inside our network, so the session service
 * checks every request it makes against public addresses (isolated is false). Needs `npx playwright-core install
 * chromium` once.
 */
export class LocalBrowserProvider implements BrowserProvider {
    readonly name = 'local';
    readonly isolated = false;
    private readonly owners = new Map<string, Browser>();

    async start(_label: string, viewport: Viewport): Promise<StartedBrowser> {
        const port = await freePort();
        const owner = await chromium.launch({
            headless: true,
            args: [`--remote-debugging-port=${port}`, `--window-size=${viewport.width},${viewport.height}`],
        });
        const id = `local-${port}`;
        this.owners.set(id, owner);
        return { id, endpoint: `http://127.0.0.1:${port}` };
    }

    connect(_id: string, endpoint: string | null): Promise<Browser> {
        if (!endpoint) throw new Error('A local browser session has no endpoint');
        return chromium.connectOverCDP(endpoint, { timeout: 15_000 });
    }

    async alive(_id: string, endpoint: string | null): Promise<boolean> {
        if (!endpoint) return false;
        try {
            const response = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2000) });
            return response.ok;
        } catch {
            return false;
        }
    }

    async stop(id: string, endpoint: string | null): Promise<void> {
        const owner = this.owners.get(id);
        if (owner) {
            this.owners.delete(id);
            await owner.close().catch(() => undefined);
            return;
        }
        if (endpoint) {
            const browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 }).catch(() => null);
            const cdp = browser ? await browser.newBrowserCDPSession().catch(() => null) : null;
            await cdp?.send('Browser.close').catch(() => undefined);
        }
    }
}
