import { useRenderTool } from '@copilotkit/react-core/v2'
import { type StreamGroup, type ToolCall, type ToolRendererProps, type ToolRenderers, ToolRow, useActivity } from '@pgege/kaboo-react'
import { Loader2, ShoppingBag } from 'lucide-react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { paths } from '@/config/paths'
import { useCartDrawer } from '@/features/cart/components/cart-drawer'
import { assetUrl } from '@/features/catalog/api'
import { ProductCard } from '@/features/catalog/components/product-card'
import { formatMoney } from '@/lib/shop-api'

type Price = { min: number; max: number } | { value: number }

type SearchItem = {
  slug: string
  productName: string
  currencyCode: string
  inStock?: boolean | null
  priceWithTax?: Price
  productAsset?: { preview: string } | null
}

type Product = {
  slug: string
  name: string
  featuredAsset?: { preview: string } | null
  variants?: Array<{ priceWithTax: number; currencyCode: string; stockLevel?: string }>
}

type Cart = { totalQuantity?: number; subTotalWithTax?: number; currencyCode?: string; lines?: unknown[] }

const TOOLS = ['shopper___run_query', 'shopper___run_mutation']

const PENDING: Record<string, string> = {
  search: 'Searching the catalog…',
  product: 'Looking at the product…',
  activeOrder: 'Checking your cart…',
  addItemToOrder: 'Adding to your cart…',
  adjustOrderLine: 'Updating your cart…',
  removeOrderLine: 'Updating your cart…',
}

function rootField(input: unknown): string | undefined {
  const document = (input as { document?: unknown } | undefined)?.document
  if (typeof document !== 'string') return undefined
  return document.match(/^\s*(?:(?:query|mutation)\b[^{]*)?\{\s*(?:\w+\s*:\s*)?(\w+)/)?.[1]
}

function dataOf(result: unknown): Record<string, unknown> | undefined {
  try {
    const body = typeof result === 'string' ? JSON.parse(result) : result
    return (body as { data?: Record<string, unknown> } | null)?.data ?? undefined
  } catch {
    return undefined
  }
}

function priceLabel(price: Price | undefined, currency: string) {
  if (!price) return ''
  if ('value' in price) return formatMoney(price.value, currency)
  return price.min === price.max ? formatMoney(price.min, currency) : `From ${formatMoney(price.min, currency)}`
}

function Pending({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground my-2 flex items-center gap-2 text-sm">
      <Loader2 className="size-4 animate-spin" />
      {label}
    </div>
  )
}

function ProductResults({ items }: { items?: SearchItem[] }) {
  if (!items?.length) return null
  return (
    <div className="my-2 grid grid-cols-2 gap-3">
      {items.slice(0, 6).map(item => (
        <ProductCard
          key={item.slug}
          compact
          href={paths.app.product.getHref(item.slug)}
          name={item.productName}
          price={priceLabel(item.priceWithTax, item.currencyCode)}
          image={assetUrl(item.productAsset?.preview, 'small')}
          inStock={item.inStock !== false}
        />
      ))}
    </div>
  )
}

function ProductDetail({ product }: { product?: Product | null }) {
  if (!product?.slug) return null
  const prices = (product.variants ?? []).map(variant => variant.priceWithTax)
  const currency = product.variants?.[0]?.currencyCode ?? 'USD'
  const price = prices.length
    ? Math.min(...prices) === Math.max(...prices)
      ? formatMoney(prices[0], currency)
      : `${formatMoney(Math.min(...prices), currency)} – ${formatMoney(Math.max(...prices), currency)}`
    : ''
  return (
    <div className="my-2 w-1/2">
      <ProductCard
        compact
        href={paths.app.product.getHref(product.slug)}
        name={product.name}
        price={price}
        image={assetUrl(product.featuredAsset?.preview, 'small')}
        inStock={(product.variants ?? []).some(variant => variant.stockLevel !== 'OUT_OF_STOCK')}
      />
    </div>
  )
}

function CartResult({ cart }: { cart?: Cart | null }) {
  const { setOpen } = useCartDrawer()
  if (!cart || typeof cart.totalQuantity !== 'number') return null
  return (
    <div className="bg-muted/40 my-2 flex items-center gap-3 rounded-lg border p-3">
      <ShoppingBag className="text-muted-foreground size-5 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">
          {cart.totalQuantity} item{cart.totalQuantity === 1 ? '' : 's'} in your cart
        </p>
        {typeof cart.subTotalWithTax === 'number' && cart.currencyCode && (
          <p className="text-muted-foreground">Subtotal {formatMoney(cart.subTotalWithTax, cart.currencyCode)}</p>
        )}
      </div>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        View cart
      </Button>
    </div>
  )
}

function ToolCard({ input, result, done }: { input: unknown; result: unknown; done: boolean }) {
  const field = rootField(input)
  if (!field || !(field in PENDING)) return null
  if (!done) return <Pending label={PENDING[field]} />
  const data = dataOf(result)
  if (field === 'search') return <ProductResults items={(data?.search as { items?: SearchItem[] } | undefined)?.items} />
  if (field === 'product') return <ProductDetail product={data?.product as Product | null | undefined} />
  return <CartResult cart={data?.[field] as Cart | null | undefined} />
}

const RECIPE_TOOL = 'skills___load_skill'

function findTool(groups: Record<string, StreamGroup>, toolCallId: string | undefined): ToolCall | undefined {
  if (!toolCallId) return undefined
  for (const group of Object.values(groups)) {
    const match = group.tools.find(tool => tool.toolUseId === toolCallId)
    if (match) return match
  }
  return undefined
}

function recipeOf(input: unknown, result: unknown): { title: string; description?: string } {
  const name = (input as { name?: unknown } | null)?.name
  const fallback = { title: typeof name === 'string' ? name : 'a recipe' }
  try {
    const body = typeof result === 'string' ? JSON.parse(result) : result
    const skill = (body as { skill?: { title?: unknown; description?: unknown } } | null)?.skill
    return typeof skill?.title === 'string'
      ? { title: skill.title, description: typeof skill.description === 'string' ? skill.description : undefined }
      : fallback
  } catch {
    return fallback
  }
}

function RecipeStep({ toolCallId, input, result, done }: { toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
  const { groups } = useActivity()
  const fromActivity = findTool(groups, toolCallId)
  const raw = fromActivity?.toolResult ?? (typeof result === 'string' ? result : undefined)
  const recipe = recipeOf(input, result)
  return (
    <div className="kaboo-inline-tool">
      <ToolRow
        tool={{
          toolUseId: toolCallId ?? RECIPE_TOOL,
          toolName: RECIPE_TOOL,
          toolLabel: fromActivity?.toolLabel || 'Reading a recipe',
          toolInput: recipe.title,
          toolResult: recipe.description ?? raw,
          status: fromActivity?.status ?? (done ? 'success' : 'running'),
        }}
      />
    </div>
  )
}

const anyParameters = z.record(z.string(), z.unknown())

function useShopperToolCard(name: string) {
  useRenderTool(
    {
      name,
      parameters: anyParameters,
      render: ({ status, parameters, result }) => <ToolCard input={parameters} result={result} done={status === 'complete'} />,
    },
    [],
  )
}

export function ShopperToolCards() {
  useShopperToolCard('shopper___run_query')
  useShopperToolCard('shopper___run_mutation')
  useRenderTool(
    {
      name: RECIPE_TOOL,
      parameters: anyParameters,
      render: ({ status, parameters, result, toolCallId }) => (
        <RecipeStep toolCallId={toolCallId} input={parameters} result={result} done={status === 'complete'} />
      ),
    },
    [],
  )
  return null
}

function TimelineCard({ tool }: ToolRendererProps) {
  return <ToolCard input={tool.toolInput} result={tool.toolResult} done={tool.status !== 'running'} />
}

export const shopperToolRenderers: ToolRenderers = Object.fromEntries(TOOLS.map(name => [name, TimelineCard]))
