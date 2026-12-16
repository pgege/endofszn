import { SearchError, SearchRequest, SearchResponse, WebSearchProvider } from './search-provider';

const ENDPOINT = 'https://api.tavily.com/search';

interface TavilyResult {
    title?: string;
    url?: string;
    content?: string;
    raw_content?: string | null;
    published_date?: string | null;
}

interface TavilyImage {
    url?: string;
    description?: string | null;
}

/** Tavily's search API: built for agents, with each result's page content and image results. Needs TAVILY_API_KEY. */
export class TavilySearchProvider implements WebSearchProvider {
    readonly name = 'tavily';
    readonly label = 'Tavily';

    async search(request: SearchRequest, signal: AbortSignal): Promise<SearchResponse> {
        const key = process.env.TAVILY_API_KEY?.trim();
        if (!key) {
            throw new SearchError('unavailable', 'web search is not set up (TAVILY_API_KEY is missing)');
        }
        const images = request.kind === 'images';
        let response: Response;
        try {
            response = await fetch(ENDPOINT, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
                body: JSON.stringify({
                    query: request.query,
                    max_results: request.limit,
                    topic: request.kind === 'news' ? 'news' : 'general',
                    search_depth: 'basic',
                    ...(request.recency ? { time_range: request.recency } : {}),
                    ...(request.sites?.length ? { include_domains: request.sites } : {}),
                    include_raw_content: images ? false : 'markdown',
                    include_images: images,
                    include_image_descriptions: images,
                }),
                signal,
            });
        } catch (error) {
            throw new SearchError((error as Error).name === 'AbortError' || (error as Error).name === 'TimeoutError' ? 'busy' : 'failed', 'Tavily could not be reached');
        }
        if (response.status === 401 || response.status === 403) throw new SearchError('unavailable', 'the Tavily key was refused');
        if (response.status === 429) throw new SearchError('busy', 'Tavily is rate limiting searches');
        if (response.status === 432 || response.status === 433) throw new SearchError('unavailable', "the Tavily plan's limit is reached");
        if (response.status === 400) throw new SearchError('refused', `Tavily refused the search: ${(await response.text()).slice(0, 200)}`);
        if (!response.ok) throw new SearchError('failed', `Tavily answered ${response.status}`);
        const body = (await response.json()) as { results?: TavilyResult[]; images?: Array<TavilyImage | string> };
        return {
            results: (body.results ?? [])
                .filter(result => result.url)
                .map(result => ({
                    title: result.title?.trim() || result.url!,
                    url: result.url!,
                    content: (result.raw_content || result.content || '').trim(),
                    published: result.published_date ?? null,
                })),
            images: (body.images ?? [])
                .map(image => (typeof image === 'string' ? { url: image } : image))
                .filter((image): image is TavilyImage & { url: string } => !!image.url)
                .map(image => ({ url: image.url, description: image.description ?? null, page: null })),
        };
    }
}
