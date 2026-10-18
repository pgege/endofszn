import { clientLoaderFor, getKitConfig, Seo, shop } from '@endofszn/storefront-kit';
import { CollectionShowcase } from '../blocks/CollectionShowcase';
import { Faq } from '../blocks/Faq';
import { Hero } from '../blocks/Hero';
import { Lookbook } from '../blocks/Lookbook';
import { ProductRow } from '../blocks/ProductRow';
import { Reviews } from '../blocks/Reviews';
import type { Route } from './+types/home';

async function load() {
  const [featured, collections] = await Promise.all([shop.search({ take: 8 }), shop.collections()]);
  return { featured: featured.items, collections };
}

export const loader = load;
export const clientLoader = clientLoaderFor(load);

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <>
      <Seo title={getKitConfig().storeName || 'Shop'} description="Independent goods, made in small runs." />
      <Hero />
      <ProductRow products={loaderData.featured} />
      <CollectionShowcase collections={loaderData.collections} />
      <Lookbook />
      <Reviews />
      <Faq />
    </>
  );
}
