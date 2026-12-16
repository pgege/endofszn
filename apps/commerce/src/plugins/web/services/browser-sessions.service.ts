import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { EventBus, ForbiddenError, ID, Logger, ProcessContext, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright-core';
import { IsNull, LessThan } from 'typeorm';
import { AssistantFileService } from '../../assistant/services/assistant-file.service';
import { checkedUrl, PublicFetchError } from '../../brand/services/public-fetch';
import { BrowserDevice, WebBrowserSession } from '../entities/web-browser-session.entity';
import { BrowserProvider, Viewport } from '../providers/browser-provider';
import { WebRouter } from '../providers/router';
import { WebResearchEvent } from '../web.events';
import { act, BrowserAction, DriverError, elementFor, readPage, screenshots, settle, Shot } from './page-driver';
import { captureOutline, formatOutline, Outline, outlineChanges, remember } from './page-outline';
import { isPublicHost } from './public-host';
import { WebUsageService } from './web-usage.service';

const LOG = 'BrowserSessions';
const VIEWPORTS: Record<BrowserDevice, Viewport> = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const PHONE_AGENT =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IDLE_MS = 10 * 60 * 1000;
const LONGEST_MS = 30 * 60 * 1000;
const KEEP_CONNECTED_MS = 60 * 1000;
const perStore = () => Number(process.env.WEB_BROWSERS_PER_STORE || 2);

export interface OpenBrowserInput {
    url: string;
    device?: string | null;
    conversation?: string | null;
}

interface Connection {
    browser: Browser;
    notes: string[];
    prepared: WeakSet<Page>;
    cdp: Map<Page, CDPSession>;
    timer?: NodeJS.Timeout;
}

/**
 * Browsers the assistants research with. Read-only on other people's sites: only GET navigations, no downloads or
 * dialogs, no typing into password or card fields, only public addresses. Every call reconnects to the provider's
 * session (or reuses this task's connection for a minute), so any commerce task can carry a session on.
 */
@Injectable()
export class BrowserSessionsService implements OnApplicationBootstrap, OnApplicationShutdown {
    private readonly connections = new Map<string, Connection>();
    private readonly locks = new Map<string, Promise<unknown>>();
    private sweeper?: NodeJS.Timeout;

    constructor(
        private connection: TransactionalConnection,
        private router: WebRouter,
        private usage: WebUsageService,
        private files: AssistantFileService,
        private eventBus: EventBus,
        private processContext: ProcessContext,
    ) {}

    onApplicationBootstrap() {
        if (this.processContext.isServer) {
            this.sweeper = setInterval(() => void this.sweep().catch(error => Logger.warn(`Closing idle browsers failed: ${String(error)}`, LOG)), 60_000);
            this.sweeper.unref();
        }
    }

    async onApplicationShutdown() {
        if (this.sweeper) clearInterval(this.sweeper);
        await Promise.all([...this.connections.values()].map(connection => connection.browser.close().catch(() => undefined)));
    }

    async open(ctx: RequestContext, input: OpenBrowserInput) {
        const owner = await this.files.ownerFor(ctx, input.conversation);
        const provider = this.provider();
        const url = this.publicUrl(input.url);
        const device: BrowserDevice = input.device === 'PHONE' ? 'phone' : 'desktop';
        await this.sweep(owner.channelId);
        const open = await this.repository().count({ where: { channelId: owner.channelId, closedAt: IsNull() } });
        if (open >= perStore()) {
            throw new UserInputError(`This store already has ${open} browsers open. Close one with browser_close first.`);
        }
        await this.usage.use(owner.channelId, 'page');
        const started = await provider.start(`endofszn-${String(owner.channelId)}-${Date.now()}`, VIEWPORTS[device], LONGEST_MS / 1000);
        const session = await this.repository().save(
            new WebBrowserSession({
                channelId: owner.channelId,
                userId: owner.userId,
                conversation: owner.conversation,
                provider: provider.name,
                providerSessionId: started.id,
                endpoint: started.endpoint,
                device,
                tab: 0,
                url,
                outline: null,
                lastUsedAt: new Date(),
                closedAt: null,
            }),
        );
        try {
            return await this.withPage(session, async page => {
                await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(error => {
                    throw new DriverError(`The page didn't open: ${(error as Error).message.split('\n')[0]}`);
                });
                await this.eventBus.publish(new WebResearchEvent(ctx, 'opened', { url, provider: provider.name }));
                return this.view(session, page, { screenshot: true });
            });
        } catch (error) {
            await this.end(session).catch(() => undefined);
            if (error instanceof DriverError) throw new UserInputError(error.message);
            throw error;
        }
    }

    async act(ctx: RequestContext, id: ID, action: BrowserAction, screenshot = true) {
        const session = await this.mine(ctx, id);
        if (action.goto) {
            this.publicUrl(action.goto);
            await this.usage.use(session.channelId, 'page');
        }
        return this.run(session, async page => {
            let next = await act(page, action, session.outline, value => this.publicUrl(value));
            if (next.url().startsWith('chrome-error://') && (this.connections.get(String(session.id))?.notes.length ?? 0) > 0) {
                // A stopped form submission leaves Chrome's error page: go back to the page the agent was on.
                await next.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
                next = next.isClosed() ? page : next;
            }
            if (next !== page) session.tab = next.context().pages().indexOf(next);
            if (action.goto) await this.eventBus.publish(new WebResearchEvent(ctx, 'opened', { url: next.url(), provider: session.provider }));
            return this.view(session, next, { screenshot });
        });
    }

    async look(ctx: RequestContext, id: ID, options: { fullPage?: boolean | null; ref?: string | null }) {
        const session = await this.mine(ctx, id);
        return this.run(session, async page => {
            let element;
            if (options.ref) element = elementFor(page, options.ref, session.outline, await captureOutline(page));
            return this.view(session, page, { screenshot: true, fullPage: !!options.fullPage, element });
        });
    }

    async read(ctx: RequestContext, id: ID, offset = 0) {
        const session = await this.mine(ctx, id);
        return this.run(session, async page => ({ session: String(session.id), url: page.url(), title: await page.title().catch(() => ''), ...(await readPage(page, offset)) }));
    }

    async close(ctx: RequestContext, id: ID): Promise<boolean> {
        const session = await this.mine(ctx, id);
        await this.end(session);
        return true;
    }

    /** Closes browsers idle for 10 minutes or open for 30, for one store or all. */
    async sweep(channelId?: ID): Promise<void> {
        const now = Date.now();
        const stale = await this.repository().find({
            where: [
                { ...(channelId ? { channelId } : {}), closedAt: IsNull(), lastUsedAt: LessThan(new Date(now - IDLE_MS)) },
                { ...(channelId ? { channelId } : {}), closedAt: IsNull(), createdAt: LessThan(new Date(now - LONGEST_MS)) },
            ],
        });
        await Promise.all(stale.map(session => this.end(session)));
    }

    private provider(): BrowserProvider {
        const provider = this.router.browserProvider();
        if (!provider) throw new UserInputError("The browser isn't set up on this platform");
        return provider;
    }

    private repository() {
        return this.connection.rawConnection.getRepository(WebBrowserSession);
    }

    private publicUrl(value: string): string {
        try {
            return checkedUrl(value).toString();
        } catch (error) {
            throw new UserInputError(error instanceof PublicFetchError ? error.message : 'Use a full web address, such as https://example.com');
        }
    }

    private async mine(ctx: RequestContext, id: ID): Promise<WebBrowserSession> {
        if (!ctx.activeUserId) throw new ForbiddenError();
        const session = await this.repository().findOne({ where: { id, channelId: ctx.channelId, userId: ctx.activeUserId } });
        if (!session) throw new UserInputError(`There is no browser ${String(id)} in this chat. Open one with browser_open.`);
        if (session.closedAt) throw new UserInputError(`Browser ${String(id)} was closed (they close after 10 idle minutes). Open a new one.`);
        return session;
    }

    private async run<T>(session: WebBrowserSession, work: (page: Page) => Promise<T>): Promise<T> {
        try {
            return await this.withPage(session, work);
        } catch (error) {
            if (error instanceof DriverError) throw new UserInputError(error.message);
            throw error;
        }
    }

    /** Runs work on the session's current tab, one call at a time per session, then saves where it got to. */
    private async withPage<T>(session: WebBrowserSession, work: (page: Page) => Promise<T>): Promise<T> {
        const key = String(session.id);
        const before = this.locks.get(key) ?? Promise.resolve();
        const run = before.catch(() => undefined).then(async () => {
            const connection = await this.connect(session);
            const context = connection.browser.contexts()[0] ?? (await connection.browser.newContext());
            const pages = context.pages();
            const page = pages[session.tab] ?? pages[0] ?? (await context.newPage());
            await this.prepare(session, connection, context, page);
            try {
                return await work(page);
            } finally {
                session.lastUsedAt = new Date();
                await this.repository().save(session);
                this.release(key, connection);
            }
        });
        this.locks.set(key, run);
        try {
            return await run;
        } finally {
            if (this.locks.get(key) === run) this.locks.delete(key);
        }
    }

    private async connect(session: WebBrowserSession): Promise<Connection> {
        const key = String(session.id);
        const cached = this.connections.get(key);
        if (cached?.browser.isConnected()) {
            if (cached.timer) clearTimeout(cached.timer);
            return cached;
        }
        const provider = this.provider();
        let browser: Browser;
        try {
            browser = await provider.connect(session.providerSessionId, session.endpoint);
        } catch (error) {
            Logger.warn(`Browser ${key} could not be reached: ${String(error)}`, LOG);
            await this.end(session);
            throw new UserInputError(`Browser ${key} has ended. Open a new one with browser_open.`);
        }
        const connection: Connection = { browser, notes: [], prepared: new WeakSet(), cdp: new Map() };
        this.connections.set(key, connection);
        return connection;
    }

    private release(key: string, connection: Connection) {
        connection.timer = setTimeout(() => {
            if (this.connections.get(key) === connection) this.connections.delete(key);
            void connection.browser.close().catch(() => undefined);
        }, KEEP_CONNECTED_MS);
        connection.timer.unref();
    }

    /** The read-only rules and the phone, once per connection and tab. */
    private async prepare(session: WebBrowserSession, connection: Connection, context: BrowserContext, page: Page) {
        if (!connection.prepared.has(page)) {
            connection.prepared.add(page);
            page.on('dialog', dialog => {
                connection.notes.push(`A ${dialog.type()} said "${dialog.message().slice(0, 120)}" and was dismissed.`);
                void dialog.dismiss().catch(() => undefined);
            });
            page.on('download', download => {
                connection.notes.push(`A download (${download.suggestedFilename()}) was blocked.`);
                void download.cancel().catch(() => undefined);
            });
            if (session.device === 'phone') {
                const cdp = await context.newCDPSession(page);
                connection.cdp.set(page, cdp);
                await cdp.send('Emulation.setUserAgentOverride', { userAgent: PHONE_AGENT }).catch(() => undefined);
                await cdp
                    .send('Emulation.setDeviceMetricsOverride', { ...VIEWPORTS.phone, deviceScaleFactor: 2, mobile: true })
                    .catch(() => undefined);
                await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }).catch(() => undefined);
            }
        }
        if ((context as unknown as { __endofszn?: boolean }).__endofszn) return;
        (context as unknown as { __endofszn?: boolean }).__endofszn = true;
        const isolated = this.provider().isolated;
        await context.route('**/*', async route => {
            const request = route.request();
            let url: URL;
            try {
                url = new URL(request.url());
            } catch {
                return route.abort('blockedbyclient');
            }
            if (request.isNavigationRequest() && request.method() !== 'GET') {
                connection.notes.push(`A form tried to send data (${request.method()} ${url.host}); browsing is read-only, so it was stopped.`);
                return route.abort('blockedbyclient');
            }
            if (!isolated && /^https?:$/.test(url.protocol) && !(await isPublicHost(url.hostname))) {
                if (request.isNavigationRequest()) connection.notes.push(`${url.host} isn't a public website, so it wasn't opened.`);
                return route.abort('blockedbyclient');
            }
            return route.continue();
        });
    }

    private async view(
        session: WebBrowserSession,
        page: Page,
        options: { screenshot?: boolean; fullPage?: boolean; element?: ReturnType<typeof elementFor> },
    ) {
        await settle(page);
        const connection = this.connections.get(String(session.id));
        const outline: Outline = await captureOutline(page);
        const changes = outlineChanges(session.outline, outline);
        session.outline = remember(outline);
        session.url = page.url();
        const pages = page.context().pages();
        session.tab = Math.max(0, pages.indexOf(page));
        const shots: Shot[] = options.screenshot ? await screenshots(page, { fullPage: options.fullPage, element: options.element }).catch(() => []) : [];
        const notes = connection ? connection.notes.splice(0) : [];
        return {
            session: String(session.id),
            url: page.url(),
            title: await page.title().catch(() => ''),
            device: session.device === 'phone' ? 'PHONE' : 'DESKTOP',
            tabs: await Promise.all(pages.map(async (tab, index) => ({ index, title: await tab.title().catch(() => ''), url: tab.url(), active: tab === page }))),
            outline: formatOutline(outline),
            changes,
            notes,
            screenshots: shots.map(shot => ({ url: `data:image/jpeg;base64,${shot.data.toString('base64')}`, width: shot.width, height: shot.height, mimeType: 'image/jpeg' })),
        };
    }

    private async end(session: WebBrowserSession): Promise<void> {
        const key = String(session.id);
        const connection = this.connections.get(key);
        if (connection) {
            this.connections.delete(key);
            if (connection.timer) clearTimeout(connection.timer);
            await connection.browser.close().catch(() => undefined);
        }
        const provider = this.router.browserProvider();
        if (provider?.name === session.provider) await provider.stop(session.providerSessionId, session.endpoint).catch(() => undefined);
        session.closedAt = new Date();
        await this.repository().save(session);
    }
}
