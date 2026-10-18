import { Hero } from '../blocks/Hero';
import { ProductRow } from '../blocks/ProductRow';

const products = [
  { slug: 'washed-logo-tee', name: 'Washed Logo Tee', price: '$38.00' },
  { slug: 'heavyweight-hoodie', name: 'Heavyweight Hoodie', price: '$72.00' },
];

export function meta() {
  return [{ title: 'Northside Streetwear' }, { name: 'description', content: 'Streetwear made in small runs.' }];
}

export default function Home() {
  return (
    <main>
      <Hero />
      <ProductRow title="New arrivals" products={products} />
    </main>
  );
}
