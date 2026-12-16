/**
 * The port for web search. A provider turns a query into ranked results with each page's main content, and pictures
 * for an image search. Adding a provider is one adapter file and one line in SEARCH_PROVIDERS (router.ts).
 */

export type SearchKind = 'web' | 'news' | 'images';
export type Recency = 'day' | 'week' | 'month' | 'year';

export interface SearchRequest {
    query: string;
    kind: SearchKind;
    /** Only these sites, such as ["example.com"]. */
    sites?: string[];
    recency?: Recency;
    /** 1 to 10 results. */
    limit: number;
}

export interface SearchResult {
    title: string;
    url: string;
    /** The page's main content as plain text or markdown, trimmed by the service. */
    content: string;
    published?: string | null;
}

export interface SearchImage {
    url: string;
    description?: string | null;
    /** The page the picture is on, when the provider says. */
    page?: string | null;
}

export interface SearchResponse {
    results: SearchResult[];
    images: SearchImage[];
}

export type SearchErrorKind = 'refused' | 'busy' | 'unavailable' | 'failed';

export class SearchError extends Error {
    constructor(
        public readonly kind: SearchErrorKind,
        message: string,
    ) {
        super(message);
    }
}

export interface WebSearchProvider {
    /** The name used in WEB_SEARCH_PROVIDER. */
    readonly name: string;
    /** How the activity log names it, such as "Tavily". */
    readonly label: string;
    search(request: SearchRequest, signal: AbortSignal): Promise<SearchResponse>;
}
