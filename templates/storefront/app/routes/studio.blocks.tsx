import { ContentProvider, Seo, type Collection, type ProductSummary } from '@endofszn/storefront-kit';
import { content } from '../content';
import { AnnouncementBar } from '../blocks/AnnouncementBar';
import { CollectionShowcase } from '../blocks/CollectionShowcase';
import { Faq } from '../blocks/Faq';
import { Hero } from '../blocks/Hero';
import { HeroFullBleed } from '../blocks/HeroFullBleed';
import { HeroSplit } from '../blocks/HeroSplit';
import { Lookbook } from '../blocks/Lookbook';
import { ProductGrid } from '../blocks/ProductGrid';
import { ProductRow } from '../blocks/ProductRow';
import { Reviews } from '../blocks/Reviews';
import { Story } from '../blocks/Story';

const products: ProductSummary[] = ['Washed Logo Tee', 'Heavyweight Hoodie', 'Canvas Tote', 'Rib Beanie'].map((name, index) => ({
  productId: String(index + 1),
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  description: '',
  image: null,
  price: { __typename: 'SinglePrice', value: 3800 + index * 1000 },
  currencyCode: 'USD',
  inStock: index !== 3,
}));

const collections: Collection[] = ['New arrivals', 'Outerwear', 'Accessories'].map((name, index) => ({
  id: String(index + 1),
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  description: '',
  featuredAsset: null,
}));

const sample = {
  announcement: { show: true, text: 'Sample announcement', link: { label: 'Sample link', to: '/' } },
  story: {
    show: true,
    heading: 'Sample story',
    body: 'Sample text for the story block.',
    image: { id: null, preview: '/studio/sample.svg', alt: 'Sample picture' },
  },
  lookbook: {
    items: [1, 2, 3].map(index => ({
      image: { id: null, preview: '/studio/sample.svg', alt: `Sample look ${index}` },
      caption: `Sample caption ${index}`,
    })),
  },
  reviews: { items: [{ quote: 'Sample review text', name: 'Sample shopper' }] },
  faq: { items: [{ question: 'Sample question?', answer: 'Sample answer.' }] },
};

export default function Blocks() {
  return (
    <ContentProvider schema={content} stored={sample}>
      <Seo title="Blocks" noindex />
      <div data-block="AnnouncementBar">
        <AnnouncementBar />
      </div>
      <div data-block="Hero">
        <Hero />
      </div>
      <div data-block="HeroFullBleed">
        <HeroFullBleed />
      </div>
      <div data-block="HeroSplit">
        <HeroSplit />
      </div>
      <div data-block="ProductRow">
        <ProductRow products={products} />
      </div>
      <div data-block="ProductGrid" className="site py-16">
        <ProductGrid products={products} />
      </div>
      <div data-block="CollectionShowcase">
        <CollectionShowcase collections={collections} />
      </div>
      <div data-block="Story">
        <Story />
      </div>
      <div data-block="Lookbook">
        <Lookbook />
      </div>
      <div data-block="Reviews">
        <Reviews />
      </div>
      <div data-block="Faq">
        <Faq />
      </div>
    </ContentProvider>
  );
}
