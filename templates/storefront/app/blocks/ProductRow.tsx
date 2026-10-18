import { Text, type ProductSummary } from '@endofszn/storefront-kit';
import { Link } from 'react-router';
import { ProductCard } from '../components/product-card';

export function ProductRow({ products }: { products: ProductSummary[] }) {
  if (!products.length) return null;
  return (
    <section className="site py-16">
      <div className="flex items-end justify-between gap-4">
        <Text field="featured.heading" as="h2" className="text-2xl tracking-tight md:text-3xl" />
        <Link to="/collections/all" className="text-sm underline underline-offset-4">
          View all
        </Link>
      </div>
      <ul className="-mx-5 mt-8 flex snap-x gap-4 overflow-x-auto px-5 pb-2 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0">
        {products.map(product => (
          <li key={product.productId} className="w-[70%] shrink-0 snap-start md:w-auto">
            <ProductCard product={product} />
          </li>
        ))}
      </ul>
    </section>
  );
}
