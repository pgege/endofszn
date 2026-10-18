import { clientLoaderFor, Seo, shop, useContent } from '@endofszn/storefront-kit';
import { CollectionShowcase } from '../blocks/CollectionShowcase';
import { Faq } from '../blocks/Faq';
import { Hero } from '../blocks/Hero';
import { Lookbook } from '../blocks/Lookbook';
import { ProductRow } from '../blocks/ProductRow';
import { Reviews } from '../blocks/Reviews';
import { Story } from '../blocks/Story';
import type { Route } from './+types/home';

async function load() {
  const [featured, collections] = await Promise.all([shop.search({ take: 8 }), shop.collections()]);
  return { featured: featured.items, collections };
}

export const loader = load;
export const clientLoader = clientLoaderFor(load);

export default function Home({ loaderData }: Route.ComponentProps) {
  const { site, hero } = useContent();
  return (
    <>
      <Seo title={hero.headline} description={site.description} image={hero.image.preview ? { preview: hero.image.preview } : null} />
      <Hero />
      <ProductRow products={loaderData.featured} />
      <CollectionShowcase collections={loaderData.collections} />
      <Story />
      <Lookbook />
      <Reviews />
      <Faq />
    </>
  );
}
