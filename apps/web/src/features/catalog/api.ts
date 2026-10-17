import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useStore } from '@/lib/store'

export type Price = { __typename: 'PriceRange'; min: number; max: number } | { __typename: 'SinglePrice'; value: number }

export type ProductSummary = {
  productId: string
  productName: string
  slug: string
  description: string
  productAsset: { preview: string } | null
  price: Price
  currencyCode: string
  inStock: boolean
}

export type ProductOption = { id: string; code: string; name: string; groupId: string }

export type ProductVariant = {
  id: string
  name: string
  sku: string
  price: number
  currencyCode: string
  stockLevel: string
  options: ProductOption[]
}

export type Product = {
  id: string
  name: string
  slug: string
  description: string
  featuredAsset: { preview: string } | null
  optionGroups: Array<{ id: string; code: string; name: string; options: Array<{ id: string; code: string; name: string }> }>
  variants: ProductVariant[]
}

export type Collection = { id: string; name: string; slug: string }

export const PRODUCT_SUMMARY_FIELDS = `
  productId
  productName
  slug
  description
  productAsset { preview }
  price {
    __typename
    ... on PriceRange { min max }
    ... on SinglePrice { value }
  }
  currencyCode
  inStock
`

const SEARCH = `
  query Search($input: SearchInput!) {
    search(input: $input) {
      totalItems
      items { ${PRODUCT_SUMMARY_FIELDS} }
    }
  }
`

const COLLECTIONS = `
  query Collections {
    collections(options: { topLevelOnly: true, sort: { position: ASC } }) { items { id name slug } }
  }
`

const PRODUCT = `
  query Product($slug: String!) {
    product(slug: $slug) {
      id
      name
      slug
      description
      featuredAsset { preview }
      optionGroups { id code name options { id code name } }
      variants { id name sku price currencyCode stockLevel options { id code name groupId } }
    }
  }
`

export const catalogKeys = {
  all: ['catalog'] as const,
  search: (term: string, collection: string | null) => [...catalogKeys.all, 'search', term, collection] as const,
  collections: () => [...catalogKeys.all, 'collections'] as const,
  product: (slug: string) => [...catalogKeys.all, 'product', slug] as const,
}

export function useProductSearch(term: string, collectionSlug: string | null) {
  const { shop } = useStore()
  return useQuery({
    queryKey: catalogKeys.search(term, collectionSlug),
    queryFn: async () =>
      (
        await shop<{ search: { totalItems: number; items: ProductSummary[] } }>(SEARCH, {
          input: {
            term: term || undefined,
            collectionSlug: collectionSlug ?? undefined,
            groupByProduct: true,
            take: 48,
          },
        })
      ).search,
    placeholderData: keepPreviousData,
  })
}

export function useCollections() {
  const { shop } = useStore()
  return useQuery({
    queryKey: catalogKeys.collections(),
    queryFn: async () => (await shop<{ collections: { items: Collection[] } }>(COLLECTIONS)).collections.items,
  })
}

export function useProduct(slug: string) {
  const { shop } = useStore()
  return useQuery({
    queryKey: catalogKeys.product(slug),
    queryFn: async () => (await shop<{ product: Product | null }>(PRODUCT, { slug })).product,
  })
}

export function assetUrl(preview: string | null | undefined, preset: 'thumb' | 'small' | 'medium' | 'large' = 'medium') {
  if (!preview) return null
  const path = preview.replace(/^https?:\/\/[^/]+/, '')
  return `${path}?preset=${preset}`
}

export function assetAt(preview: string, width: number) {
  return `${preview.replace(/^https?:\/\/[^/]+/, '')}?w=${width}&format=webp`
}

export function assetSrcSet(preview: string, widths: number[]) {
  return widths.map(width => `${assetAt(preview, width)} ${width}w`).join(', ')
}

export function lowestPrice(price: Price) {
  return price.__typename === 'PriceRange' ? price.min : price.value
}
