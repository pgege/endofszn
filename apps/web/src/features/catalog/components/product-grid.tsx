import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { formatMoney } from '@/lib/shop-api'
import { assetUrl, lowestPrice, ProductSummary } from '../api'
import { ProductCard } from './product-card'

export function priceLabel(product: ProductSummary) {
  const from = formatMoney(lowestPrice(product.price), product.currencyCode)
  return product.price.__typename === 'PriceRange' && product.price.min !== product.price.max ? `From ${from}` : from
}

export function ProductGrid({ products, isLoading }: { products: ProductSummary[]; isLoading?: boolean }) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="aspect-square w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
      {products.map(product => (
        <ProductCard
          key={product.productId}
          href={paths.app.product.getHref(product.slug)}
          name={product.productName}
          price={priceLabel(product)}
          image={assetUrl(product.productAsset?.preview)}
          inStock={product.inStock}
        />
      ))}
    </div>
  )
}
