import { featuredCollectionSettings, refId, SectionOf } from '@endofszn/storefront-design'
import { Link } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { ProductGrid } from '@/features/catalog/components/product-grid'
import { useFeaturedCollection } from '../api'

export const schema = featuredCollectionSettings

export function FeaturedCollectionSection({ section, title }: { section: SectionOf<'featured-collection'>; title: boolean }) {
  const { heading, collection, limit, viewAll } = section.settings
  const { data } = useFeaturedCollection(refId(collection), limit)
  const Heading = title ? 'h1' : 'h2'
  if (data && (!data.collection || !data.products.length)) return null

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-4">
        {data ? (
          <Heading className="text-2xl font-semibold tracking-tight">{heading || data.collection?.name}</Heading>
        ) : (
          <Skeleton className="h-8 w-48" />
        )}
        {viewAll && data?.collection && (
          <Link to={paths.app.shop.getHref(data.collection.slug)} className="text-primary shrink-0 text-sm font-medium underline-offset-4 hover:underline">
            View all
          </Link>
        )}
      </div>
      <ProductGrid products={data?.products ?? []} isLoading={!data} />
    </div>
  )
}
