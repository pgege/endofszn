import { getKitConfig } from '../config.js';

export class ShopApiError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
    this.name = 'ShopApiError';
  }
}

type GraphQLResponse<T> = { data?: T; errors?: Array<{ message: string; extensions?: { code?: string } }> };
type ErrorResult = { __typename?: string; errorCode: string; message: string };

export async function shopRequest<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const config = getKitConfig();
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  if (config.channelToken) headers['vendure-token'] = config.channelToken;
  if (config.preview) headers['x-endofszn-preview'] = config.preview.token;
  let response: Response;
  try {
    response = await fetch(config.shopApi, { method: 'POST', credentials: 'include', headers, body: JSON.stringify({ query, variables }) });
  } catch {
    throw new ShopApiError('The store could not be reached', 'NETWORK');
  }
  const body = (await response.json().catch(() => ({}))) as GraphQLResponse<T>;
  const first = body.errors?.[0];
  if (first) throw new ShopApiError(first.message, first.extensions?.code);
  if (!response.ok || !body.data) throw new ShopApiError(`The store answered ${response.status}`, `HTTP_${response.status}`);
  return body.data;
}

export function unwrap<T extends object>(result: T | ErrorResult): T {
  if ('errorCode' in result) throw new ShopApiError(result.message, result.errorCode);
  return result;
}
