import { ClientError, GraphQLClient } from 'graphql-request'

export class ShopApiError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message)
    this.name = 'ShopApiError'
  }
}

type ErrorResult = { __typename: string; errorCode: string; message: string }

export function createShopClient(channelToken: string) {
  const client = new GraphQLClient(`${window.location.origin}/shop-api`, {
    credentials: 'include',
    headers: { 'vendure-token': channelToken },
  })

  return async function shopRequest<T>(document: string, variables?: Record<string, unknown>): Promise<T> {
    try {
      return await client.request<T>(document, variables)
    } catch (error) {
      if (error instanceof ClientError) {
        const first = error.response.errors?.[0]
        throw new ShopApiError(first?.message ?? 'The store could not be reached', (first?.extensions?.code as string | undefined) ?? `HTTP_${error.response.status}`)
      }
      // fetch rejects only when the request never got an answer (offline, connection dropped).
      if (error instanceof TypeError) throw new ShopApiError('The store could not be reached', 'NETWORK')
      throw error
    }
  }
}

export type ShopRequest = ReturnType<typeof createShopClient>

export function unwrap<T extends { __typename: string }>(result: T | ErrorResult): T {
  if ('errorCode' in result) {
    throw new ShopApiError(result.message, result.errorCode)
  }
  return result
}

export function formatMoney(minorUnits: number, currencyCode: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currencyCode }).format(minorUnits / 100)
}
