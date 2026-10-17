import { ArrowLeft } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { paths } from '@/config/paths'
import { useTrack } from '@/features/analytics/analytics-provider'
import { useAddToCart } from '@/features/cart/api'
import { useCartDrawer } from '@/features/cart/components/cart-drawer'
import { assetUrl, Product, useProduct } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { useDesign } from '@/features/design/api'
import { DesignSections } from '@/features/design/components/design-sections'
import { formatMoney } from '@/lib/shop-api'
import { cn } from '@/lib/utils'

function plainText(html: string) {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''
}

function ProductDetail({ product }: { product: Product }) {
  const addToCart = useAddToCart()
  const { added } = useCartDrawer()
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(product.variants[0]?.options.map(option => [option.groupId, option.id]) ?? []),
  )

  const variant = useMemo(
    () => product.variants.find(v => v.options.every(option => selected[option.groupId] === option.id)) ?? null,
    [product.variants, selected],
  )

  const available = (groupId: string, optionId: string) =>
    product.variants.some(
      v =>
        v.stockLevel !== 'OUT_OF_STOCK' &&
        v.options.every(option => (option.groupId === groupId ? option.id === optionId : selected[option.groupId] === option.id)),
    )

  const onAdd = () => {
    if (!variant) return
    addToCart.mutate(
      { productVariantId: variant.id, quantity: 1 },
      {
        onSuccess: () =>
          added({
            name: product.name,
            variant: variant.options.length ? variant.options.map(option => option.name).join(' / ') : '',
          }),
        onError: error => toast.error(error.message),
      },
    )
  }

  const soldOut = variant?.stockLevel === 'OUT_OF_STOCK'

  return (
    <div className="grid gap-10 md:grid-cols-2">
      <ProductImage src={assetUrl(product.featuredAsset?.preview, 'large')} alt={product.name} className="aspect-square w-full" />
      <div className="flex flex-col gap-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">{product.name}</h1>
          <p className="text-xl">{variant ? formatMoney(variant.price, variant.currencyCode) : 'Unavailable'}</p>
        </div>

        {product.optionGroups.map(group => (
          <div key={group.id} className="space-y-2">
            <span className="text-sm font-medium capitalize">{group.name}</span>
            <div className="flex flex-wrap gap-2">
              {group.options.map(option => {
                const active = selected[group.id] === option.id
                return (
                  <button
                    key={option.id}
                    onClick={() => setSelected(current => ({ ...current, [group.id]: option.id }))}
                    className={cn(
                      'min-w-12 rounded-md border px-3 py-1.5 text-sm transition-colors',
                      active ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-accent',
                      !available(group.id, option.id) && !active && 'text-muted-foreground line-through',
                    )}
                  >
                    {option.name}
                  </button>
                )
              })}
            </div>
          </div>
        ))}

        <div className="flex items-center gap-3">
          <Button size="lg" onClick={onAdd} disabled={!variant || soldOut || addToCart.isPending}>
            {soldOut ? 'Sold out' : addToCart.isPending ? 'Adding…' : 'Add to cart'}
          </Button>
          {variant && variant.stockLevel === 'LOW_STOCK' && <Badge variant="secondary">Low stock</Badge>}
        </div>

        {product.description && <p className="text-muted-foreground leading-relaxed">{plainText(product.description)}</p>}
        {variant && <p className="text-muted-foreground text-xs">SKU {variant.sku}</p>}
      </div>
    </div>
  )
}

export default function ProductPage() {
  const { slug = '' } = useParams()
  const { data: product, isLoading, error } = useProduct(slug)
  const { design } = useDesign()
  useTrack('product_view', !!product, product?.id, product?.id)

  return (
    <div className="space-y-6">
      <Link to={paths.app.shop.getHref()} className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline">
        <ArrowLeft className="size-4" /> Back to the shop
      </Link>
      {isLoading ? (
        <div className="grid gap-10 md:grid-cols-2">
          <Skeleton className="aspect-square w-full" />
          <div className="space-y-4">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-24 w-full" />
          </div>
        </div>
      ) : error ? (
        <p className="text-destructive text-sm">{error.message}</p>
      ) : !product ? (
        <p data-not-found className="text-muted-foreground">
          This product isn’t available.
        </p>
      ) : (
        <>
          <ProductDetail key={product.id} product={product} />
          {design.templates.product.sections.length > 0 && (
            <div className="pt-10">
              <DesignSections sections={design.templates.product.sections} area="product" />
            </div>
          )}
        </>
      )}
    </div>
  )
}
