import { clientLoaderFor, plainText, Seo, shop } from '@endofszn/storefront-kit';
import { ProductGrid } from '../blocks/ProductGrid';
import type { Route } from './+types/collections.$slug';

async function load({ params }: Route.LoaderArgs) {
  const collection = params.slug === 'all' ? null : await shop.collection(params.slug);
  if (params.slug !== 'all' && !collection) throw new Response('Not found', { status: 404 });
  const products =
    params.slug === 'all' ? (await shop.search({ take: 48 })).items : await shop.collectionProducts(params.slug, { take: 48 });
  return { collection, products };
}

export const loader = load;
export const clientLoader = clientLoaderFor(load);

export default function CollectionPage({ loaderData }: Route.ComponentProps) {
  const { collection, products } = loaderData;
  const title = collection?.name ?? 'All products';
  return (
    <>
      <Seo title={title} description={collection ? plainText(collection.description) : undefined} image={collection?.featuredAsset} />
      <section className="site py-12 md:py-16">
        <h1 className="text-4xl tracking-tight md:text-5xl">{title}</h1>
        {collection?.description ? <p className="text-muted-foreground mt-3 max-w-2xl">{plainText(collection.description)}</p> : null}
        <ProductGrid products={products} className="mt-10" />
      </section>
    </>
  );
}
