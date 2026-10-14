import { useRenderTool } from '@copilotkit/react-core/v2'
import type { ToolRendererProps, ToolRenderers } from '@pgege/kaboo-react'
import { Loader2, ShoppingBag } from 'lucide-react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { paths } from '@/config/paths'
import { useCartDrawer } from '@/features/cart/components/cart-drawer'
import { assetUrl } from '@/features/catalog/api'
import { ProductCard } from '@/features/catalog/components/product-card'

type ToolProduct = {
  slug: string
  name: string
  price_from: number
  price_to: number
  currency: string
  in_stock: boolean | null
  image: string | null
}

type ToolProductDetail = {
  slug: string
  name: string
  image: string | null
  variants: Array<{ price: number; currency: string; in_stock: boolean }>
}

type ToolCart = {
  lines: Array<{ line_id: string; product: string; options: Record<string, string>; quantity: number; line_total: number }>
  total_quantity: number
  subtotal: number
  currency: string
}

function parse<T>(result: unknown): T | null {
  if (typeof result !== 'string') return (result as T) ?? null
  try {
    return JSON.parse(result) as T
  } catch {
    return null
  }
}

function money(amount: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount)
}

function Pending({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground my-2 flex items-center gap-2 text-sm">
      <Loader2 className="size-4 animate-spin" />
      {label}
    </div>
  )
}

function ProductResults({ result }: { result: unknown }) {
  const data = parse<{ products: ToolProduct[] }>(result)
  if (!data?.products?.length) return null
  return (
    <div className="my-2 grid grid-cols-2 gap-3">
      {data.products.slice(0, 6).map(product => (
        <ProductCard
          key={product.slug}
          compact
          href={paths.app.product.getHref(product.slug)}
          name={product.name}
          price={
            product.price_from === product.price_to
              ? money(product.price_from, product.currency)
              : `From ${money(product.price_from, product.currency)}`
          }
          image={assetUrl(product.image, 'small')}
          inStock={product.in_stock !== false}
        />
      ))}
    </div>
  )
}

function ProductDetailResult({ result }: { result: unknown }) {
  const data = parse<{ found: boolean; product: ToolProductDetail | null }>(result)
  const product = data?.product
  if (!product) return null
  const prices = product.variants.map(variant => variant.price)
  const currency = product.variants[0]?.currency ?? 'USD'
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  return (
    <div className="my-2 w-1/2">
      <ProductCard
        compact
        href={paths.app.product.getHref(product.slug)}
        name={product.name}
        price={low === high ? money(low, currency) : `${money(low, currency)} – ${money(high, currency)}`}
        image={assetUrl(product.image, 'small')}
        inStock={product.variants.some(variant => variant.in_stock)}
      />
    </div>
  )
}

function CartResult({ result }: { result: unknown }) {
  const { setOpen } = useCartDrawer()
  const data = parse<ToolCart & { cart?: ToolCart }>(result)
  const cart = data?.cart ?? data
  if (!cart?.lines) return null
  return (
    <div className="bg-muted/40 my-2 flex items-center gap-3 rounded-lg border p-3">
      <ShoppingBag className="text-muted-foreground size-5 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">
          {cart.total_quantity} item{cart.total_quantity === 1 ? '' : 's'} in your cart
        </p>
        <p className="text-muted-foreground">Subtotal {money(cart.subtotal, cart.currency)}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        View cart
      </Button>
    </div>
  )
}

const CARDS: Record<string, { pending: string; Card: React.ComponentType<{ result: unknown }> }> = {
  commerce___search_products: { pending: 'Searching the catalog…', Card: ProductResults },
  commerce___get_product: { pending: 'Looking at the product…', Card: ProductDetailResult },
  commerce___get_cart: { pending: 'Checking your cart…', Card: CartResult },
  commerce___add_to_cart: { pending: 'Adding to your cart…', Card: CartResult },
  commerce___update_cart_line: { pending: 'Updating your cart…', Card: CartResult },
}

const anyParameters = z.record(z.string(), z.unknown())

function useShopperToolCard(name: string) {
  const { pending, Card } = CARDS[name]
  useRenderTool(
    {
      name,
      parameters: anyParameters,
      render: ({ status, result }) => (status === 'complete' ? <Card result={result} /> : <Pending label={pending} />),
    },
    [],
  )
}

export function ShopperToolCards() {
  useShopperToolCard('commerce___search_products')
  useShopperToolCard('commerce___get_product')
  useShopperToolCard('commerce___get_cart')
  useShopperToolCard('commerce___add_to_cart')
  useShopperToolCard('commerce___update_cart_line')
  return null
}

function TimelineCard({ tool }: ToolRendererProps) {
  const entry = CARDS[tool.toolName]
  if (!entry) return null
  if (tool.status === 'running') return <Pending label={entry.pending} />
  const { Card } = entry
  return <Card result={tool.toolResult} />
}

export const shopperToolRenderers: ToolRenderers = Object.fromEntries(Object.keys(CARDS).map(name => [name, TimelineCard]))
