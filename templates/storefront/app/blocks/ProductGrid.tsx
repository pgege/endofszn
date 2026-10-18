import type { ProductSummary } from '@endofszn/storefront-kit';
import { ProductCard } from '../components/product-card';
import { cn } from '../lib/utils';

export function ProductGrid({ products, className }: { products: ProductSummary[]; className?: string }) {
  if (!products.length) return <p className={cn('text-muted-foreground', className)}>Nothing here yet.</p>;
  return (
    <ul className={cn('grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 lg:grid-cols-4', className)}>
      {products.map(product => (
        <li key={product.productId}>
          <ProductCard product={product} />
        </li>
      ))}
    </ul>
  );
}
