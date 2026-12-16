import type { Browser } from 'playwright-core';

/**
 * The port for a remote browser: start a session, connect to it over CDP from any commerce task, check it's still
 * there, and stop it. Everything above it (the page outline, actions, reading, screenshots) runs on the Playwright
 * Browser it returns, so any CDP browser works. Adding one is an adapter file and a line in BROWSER_PROVIDERS.
 */

export interface Viewport {
    width: number;
    height: number;
}

export interface StartedBrowser {
    /** The provider's session id, kept in WebBrowserSession. */
    id: string;
    /** A CDP endpoint, for providers that give one; null when connect() works it out from the id. */
    endpoint: string | null;
}

export interface BrowserProvider {
    /** The name used in WEB_BROWSER_PROVIDER. */
    readonly name: string;
    /** Whether the browser can only reach public addresses by itself (outside our network). */
    readonly isolated: boolean;
    start(label: string, viewport: Viewport, timeoutSeconds: number): Promise<StartedBrowser>;
    connect(id: string, endpoint: string | null): Promise<Browser>;
    alive(id: string, endpoint: string | null): Promise<boolean>;
    stop(id: string, endpoint: string | null): Promise<void>;
}
