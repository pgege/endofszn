import { Image, priceLabel, type ProductSummary } from '@endofszn/storefront-kit';
import { Link } from 'react-router';
import { cn } from '../lib/utils';

export function ProductCard({ product, className }: { product: ProductSummary; className?: string }) {
  return (
    <Link to={`/products/${product.slug}`} className={cn('group block', className)}>
      <div className="bg-muted overflow-hidden rounded-lg">
        {product.image ? (
          <Image
            asset={product.image}
            alt={product.name}
            aspect={4 / 5}
            widths={[320, 480, 640, 960]}
            sizes="(min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw"
            className="aspect-[4/5] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="aspect-[4/5] w-full" />
        )}
      </div>
      <p className="mt-3 text-sm font-medium">{product.name}</p>
      <p className="text-muted-foreground text-sm">{product.inStock ? priceLabel(product.price, product.currencyCode) : 'Sold out'}</p>
    </Link>
  );
}
