import {
  DEFAULT_DESIGN,
  DesignDocument,
  designDocumentSchema,
  footerSchema,
  headerSchema,
  pageSchema,
  refId,
  Section,
  sectionSchema,
  tokensSchema,
} from '@endofszn/storefront-design'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo } from 'react'
import { useAnalytics } from '@/features/analytics/analytics-provider'
import { setExperiment, visitorId } from '@/features/analytics/tracker'
import { PRODUCT_SUMMARY_FIELDS, ProductSummary } from '@/features/catalog/api'
import { useStore } from '@/lib/store'

export type DesignAsset = { id: string; name: string; preview: string; width: number; height: number; focalPoint: { x: number; y: number } | null }

type StorefrontDesign = {
  revisionId: string
  number: number
  preview: boolean
  document: unknown
  assets: DesignAsset[]
  experiment: { id: string; variant: string } | null
}

const PREVIEW_TOKEN = new URLSearchParams(window.location.search).get('preview')
export const FRAMED = window.parent !== window
export const SELECT_MODE = !!PREVIEW_TOKEN && new URLSearchParams(window.location.search).get('select') === '1' && FRAMED

const STOREFRONT_DESIGN = `
  query StorefrontDesign($previewToken: String, $visitorId: String) {
    storefrontDesign(previewToken: $previewToken, visitorId: $visitorId) {
      revisionId
      number
      preview
      document
      assets { id name preview width height focalPoint { x y } }
      experiment { id variant }
    }
  }
`

const FEATURED_COLLECTION = `
  query FeaturedCollection($id: ID!, $take: Int!) {
    collection(id: $id) { id name slug }
    search(input: { collectionId: $id, take: $take, groupByProduct: true }) { items { ${PRODUCT_SUMMARY_FIELDS} } }
  }
`

const COLLECTIONS_BY_ID = `
  query CollectionsById($ids: [String!]!) {
    collections(options: { filter: { id: { in: $ids } } }) { items { id name slug featuredAsset { preview } } }
  }
`

export const designKeys = {
  all: ['design'] as const,
  storefront: (visitor: string | null) => [...designKeys.all, 'storefront', PREVIEW_TOKEN, visitor] as const,
  featured: (id: string, take: number) => [...designKeys.all, 'featured', id, take] as const,
  collections: (ids: string[]) => [...designKeys.all, 'collections', ...ids] as const,
}

function sectionsOf(value: unknown): Section[] {
  return Array.isArray(value) ? value.flatMap(item => {
    const parsed = sectionSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  }) : []
}

function resolve(value: unknown): DesignDocument {
  const parsed = designDocumentSchema.safeParse(value)
  if (parsed.success) return parsed.data
  const raw = (value ?? {}) as Record<string, any>
  const part = <T,>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, input: unknown, fallback: T): T => {
    const result = schema.safeParse(input)
    return result.success ? result.data : fallback
  }
  const home = sectionsOf(raw.templates?.home?.sections)
  return {
    tokens: part(tokensSchema, raw.tokens, DEFAULT_DESIGN.tokens),
    header: part(headerSchema, raw.header, DEFAULT_DESIGN.header),
    footer: part(footerSchema, raw.footer, DEFAULT_DESIGN.footer),
    templates: {
      home: { sections: home.length ? home : DEFAULT_DESIGN.templates.home.sections },
      product: { sections: sectionsOf(raw.templates?.product?.sections) },
    },
    pages: Array.isArray(raw.pages) ? raw.pages.flatMap((page: unknown) => {
      const result = pageSchema.safeParse(page)
      return result.success ? [result.data] : []
    }) : [],
    notes: '',
  }
}

export function useDesign() {
  const { shop } = useStore()
  const { allowed } = useAnalytics()
  const visitor = allowed ? visitorId() : null
  const query = useQuery({
    queryKey: designKeys.storefront(visitor),
    queryFn: async () =>
      (await shop<{ storefrontDesign: StorefrontDesign | null }>(STOREFRONT_DESIGN, { previewToken: PREVIEW_TOKEN, visitorId: visitor })).storefrontDesign,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
  const live = query.data ?? null
  const experiment = live?.experiment ?? null
  useEffect(() => {
    setExperiment(experiment)
  }, [experiment?.id, experiment?.variant])
  const design = useMemo(() => (live ? resolve(live.document) : DEFAULT_DESIGN), [live])
  const assets = useMemo(() => new Map((live?.assets ?? []).map(asset => [String(asset.id), asset])), [live])
  const asset = useCallback((ref: string | undefined) => (ref ? assets.get(refId(ref)) : undefined), [assets])
  return {
    design,
    live: !!live,
    preview: live?.preview ?? false,
    number: live?.number ?? null,
    isLoading: query.isLoading,
    ready: !query.isLoading && !query.isPlaceholderData,
    asset,
  }
}

export function useFeaturedCollection(collectionId: string, take: number) {
  const { shop } = useStore()
  return useQuery({
    queryKey: designKeys.featured(collectionId, take),
    queryFn: async () => {
      const data = await shop<{ collection: { id: string; name: string; slug: string } | null; search: { items: ProductSummary[] } }>(FEATURED_COLLECTION, {
        id: collectionId,
        take,
      })
      return { collection: data.collection, products: data.search.items }
    },
  })
}

export function useCollectionsById(ids: string[]) {
  const { shop } = useStore()
  return useQuery({
    queryKey: designKeys.collections(ids),
    queryFn: async () => {
      const data = await shop<{ collections: { items: Array<{ id: string; name: string; slug: string; featuredAsset: { preview: string } | null }> } }>(
        COLLECTIONS_BY_ID,
        { ids },
      )
      const byId = new Map(data.collections.items.map(item => [String(item.id), item]))
      return ids.flatMap(id => byId.get(id) ?? [])
    },
  })
}
