import { Injectable } from '@nestjs/common';
import { Logger } from '@vendure/core';
import { AgentCoreBrowserProvider } from './agentcore-browser';
import { BrowserProvider } from './browser-provider';
import { LocalBrowserProvider } from './local-browser';
import { LocalSearchProvider } from './local-search';
import { WebSearchProvider } from './search-provider';
import { TavilySearchProvider } from './tavily';

export const SEARCH_PROVIDERS: Record<string, () => WebSearchProvider> = {
    tavily: () => new TavilySearchProvider(),
    local: () => new LocalSearchProvider(),
};

export const BROWSER_PROVIDERS: Record<string, () => BrowserProvider> = {
    agentcore: () => new AgentCoreBrowserProvider(),
    local: () => new LocalBrowserProvider(),
};

/**
 * Chooses the web providers by env: WEB_SEARCH_PROVIDER (default tavily) and WEB_BROWSER_PROVIDER (default local;
 * agentcore on AWS). `none` turns one off.
 */
@Injectable()
export class WebRouter {
    private search?: WebSearchProvider | null;
    private browser?: BrowserProvider | null;

    searchProvider(): WebSearchProvider | undefined {
        if (this.search === undefined) this.search = this.make('WEB_SEARCH_PROVIDER', 'tavily', SEARCH_PROVIDERS);
        return this.search ?? undefined;
    }

    browserProvider(): BrowserProvider | undefined {
        if (this.browser === undefined) this.browser = this.make('WEB_BROWSER_PROVIDER', 'local', BROWSER_PROVIDERS);
        return this.browser ?? undefined;
    }

    describe(): string {
        return `search: ${this.searchProvider()?.name ?? 'none'}, browser: ${this.browserProvider()?.name ?? 'none'}`;
    }

    private make<T>(variable: string, fallback: string, known: Record<string, () => T>): T | null {
        const name = (process.env[variable] || fallback).trim();
        if (name === 'none') return null;
        const make = known[name];
        if (!make) {
            Logger.warn(`Unknown ${variable} "${name}"; known: ${Object.keys(known).join(', ')}`, 'WebRouter');
            return null;
        }
        return make();
    }
}
