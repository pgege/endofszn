import { SearchError, SearchRequest, SearchResponse, WebSearchProvider } from './search-provider';

/**
 * Made-up results for tests and work without a search account. "test:refuse" and "test:busy" in a query fail the way
 * a real provider would.
 */
export class LocalSearchProvider implements WebSearchProvider {
    readonly name = 'local';
    readonly label = 'Local test search';

    async search(request: SearchRequest): Promise<SearchResponse> {
        if (request.query.includes('test:refuse')) throw new SearchError('refused', 'the local provider refuses test:refuse');
        if (request.query.includes('test:busy')) throw new SearchError('busy', 'the local provider is busy for test:busy');
        const site = request.sites?.[0] ?? 'example.com';
        const results = Array.from({ length: request.limit }, (_, index) => ({
            title: `${request.query} (result ${index + 1})`,
            url: `https://${site}/${encodeURIComponent(request.query.toLowerCase().replace(/\s+/g, '-'))}/${index + 1}`,
            content: `# ${request.query}\n\nA made-up page about ${request.query}, result ${index + 1} of ${request.limit}.`,
            published: request.kind === 'news' ? new Date(Date.UTC(2026, 0, index + 1)).toISOString() : null,
        }));
        return {
            results: request.kind === 'images' ? [] : results,
            images:
                request.kind === 'images'
                    ? Array.from({ length: request.limit }, (_, index) => ({ url: `https://${site}/pictures/${index + 1}.jpg`, description: `${request.query} ${index + 1}`, page: null }))
                    : [],
        };
    }
}
