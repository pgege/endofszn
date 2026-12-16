import { OnApplicationBootstrap } from '@nestjs/common';
import { Logger, PluginCommonModule, VendurePlugin } from '@vendure/core';
import { AssistantPlugin } from '../assistant/assistant.plugin';
import { webAdminApiExtensions } from './api/api-extensions';
import { WebResolver } from './api/web.resolver';
import { WebBrowserSession } from './entities/web-browser-session.entity';
import { WebResearchUse } from './entities/web-research-use.entity';
import { WebRouter } from './providers/router';
import { BrowserSessionsService } from './services/browser-sessions.service';
import { PageRenderService } from './services/page-render.service';
import { WebSearchService } from './services/web-search.service';
import { WebUsageService } from './services/web-usage.service';

/**
 * Web research for the assistants (and people): web search and a real, read-only browser, each behind a port chosen
 * by env (WEB_SEARCH_PROVIDER, WEB_BROWSER_PROVIDER).
 */
@VendurePlugin({
    imports: [PluginCommonModule, AssistantPlugin],
    entities: [WebBrowserSession, WebResearchUse],
    providers: [WebRouter, WebUsageService, WebSearchService, BrowserSessionsService, PageRenderService],
    exports: [WebSearchService, BrowserSessionsService, PageRenderService],
    adminApiExtensions: { schema: webAdminApiExtensions, resolvers: [WebResolver] },
    compatibility: '^3.8.0',
})
export class WebPlugin implements OnApplicationBootstrap {
    constructor(private router: WebRouter) {}

    onApplicationBootstrap() {
        Logger.info(`Web providers: ${this.router.describe()}`, 'WebPlugin');
    }
}
