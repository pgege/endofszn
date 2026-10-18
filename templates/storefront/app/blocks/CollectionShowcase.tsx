import { Image, Text, type Collection } from '@endofszn/storefront-kit';
import { Link } from 'react-router';

export function CollectionShowcase({ collections }: { collections: Collection[] }) {
  if (!collections.length) return null;
  return (
    <section className="site py-16">
      <Text field="collections.heading" as="h2" className="text-2xl tracking-tight md:text-3xl" />
      <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {collections.slice(0, 6).map(collection => (
          <li key={collection.id}>
            <Link to={`/collections/${collection.slug}`} className="group bg-muted relative block overflow-hidden rounded-xl">
              {collection.featuredAsset ? (
                <Image
                  asset={collection.featuredAsset}
                  alt=""
                  aspect={4 / 3}
                  widths={[480, 640, 960]}
                  sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  className="aspect-[4/3] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                />
              ) : (
                <div className="aspect-[4/3] w-full" />
              )}
              <span className="bg-background/90 absolute bottom-4 left-4 rounded-md px-3 py-1.5 text-sm font-medium">
                {collection.name}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
