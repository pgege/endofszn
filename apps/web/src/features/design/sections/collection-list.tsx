import { collectionListSettings, refId, SectionOf } from '@endofszn/storefront-design'
import { Link } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { assetUrl } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { cn } from '@/lib/utils'
import { useCollectionsById } from '../api'

export const schema = collectionListSettings

export function CollectionListSection({ section, title }: { section: SectionOf<'collection-list'>; title: boolean }) {
  const { heading, collections } = section.settings
  const { data } = useCollectionsById(collections.map(refId))
  const Heading = title ? 'h1' : 'h2'
  if (data && !data.length) return null
  const count = data?.length ?? collections.length
  const columns = count <= 2 ? 'sm:grid-cols-2' : count === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'

  return (
    <div className="space-y-5">
      {heading && <Heading className="text-2xl font-semibold tracking-tight">{heading}</Heading>}
      <ul className={cn('grid grid-cols-2 gap-4', columns)}>
        {(data ?? collections.map(id => ({ id, name: '', slug: '', featuredAsset: null }))).map(collection => (
          <li key={collection.id}>
            {data ? (
              <Link to={paths.app.shop.getHref(collection.slug)} className="group flex flex-col gap-2">
                <ProductImage
                  src={assetUrl(collection.featuredAsset?.preview, 'medium')}
                  alt=""
                  className="aspect-[4/3] w-full transition-opacity group-hover:opacity-90"
                />
                <span className="font-medium group-hover:underline">{collection.name}</span>
              </Link>
            ) : (
              <Skeleton className="aspect-[4/3] w-full" />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
