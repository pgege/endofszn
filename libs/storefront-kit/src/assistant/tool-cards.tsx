import { useRenderTool } from '@copilotkit/react-core/v2';
import { type StreamGroup, type ToolCall, type ToolRendererProps, type ToolRenderers, ToolRow, useActivity } from '@pgege/kaboo-react';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router';
import { z } from 'zod';
import { openCart, refreshCart } from '../cart/store.js';
import { assetUrl } from '../image/image.js';
import { formatMoney } from '../shop/format.js';

/** A product the assistant found, ready to show. */
export type AssistantProduct = { slug: string; href: string; name: string; price: string; image: string | null; inStock: boolean };

type Price = { min: number; max: number } | { value: number };
type SearchItem = { slug: string; productName: string; currencyCode: string; inStock?: boolean | null; priceWithTax?: Price; productAsset?: { preview: string } | null };
type Product = { slug: string; name: string; featuredAsset?: { preview: string } | null; variants?: Array<{ priceWithTax: number; currencyCode: string; stockLevel?: string }> };
type Cart = { totalQuantity?: number; subTotalWithTax?: number; currencyCode?: string };

export const ProductRenderer = createContext<((product: AssistantProduct) => ReactNode) | null>(null);

const STORE_TOOLS = ['shopper___run_query', 'shopper___run_mutation'];
const RECIPE_TOOL = 'skills___load_skill';
const CART_CHANGES = new Set(['addItemToOrder', 'adjustOrderLine', 'removeOrderLine']);

const PENDING: Record<string, string> = {
  search: 'Searching the catalog…',
  product: 'Looking at the product…',
  activeOrder: 'Checking your cart…',
  addItemToOrder: 'Adding to your cart…',
  adjustOrderLine: 'Updating your cart…',
  removeOrderLine: 'Updating your cart…',
};

function rootField(input: unknown): string | undefined {
  const document = (input as { document?: unknown } | undefined)?.document;
  if (typeof document !== 'string') return undefined;
  return document.match(/^\s*(?:(?:query|mutation)\b[^{]*)?\{\s*(?:\w+\s*:\s*)?(\w+)/)?.[1];
}

function dataOf(result: unknown): Record<string, unknown> | undefined {
  try {
    const body = typeof result === 'string' ? JSON.parse(result) : result;
    return (body as { data?: Record<string, unknown> } | null)?.data ?? undefined;
  } catch {
    return undefined;
  }
}

function priceLabel(price: Price | undefined, currency: string): string {
  if (!price) return '';
  if ('value' in price) return formatMoney(price.value, currency);
  return price.min === price.max ? formatMoney(price.min, currency) : `From ${formatMoney(price.min, currency)}`;
}

function PlainProduct({ product }: { product: AssistantProduct }) {
  return (
    <Link to={product.href} style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
      {product.image ? <img src={product.image} alt="" style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 8 }} /> : null}
      <span style={{ display: 'block', fontWeight: 500, fontSize: 14, marginTop: 6 }}>{product.name}</span>
      <span style={{ display: 'block', fontSize: 13, opacity: 0.7 }}>{product.inStock ? product.price : 'Out of stock'}</span>
    </Link>
  );
}

function ProductView({ product }: { product: AssistantProduct }) {
  const render = useContext(ProductRenderer);
  return <>{render ? render(product) : <PlainProduct product={product} />}</>;
}

const grid = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, margin: '8px 0' } as const;

function ProductResults({ items }: { items?: SearchItem[] }) {
  if (!items?.length) return null;
  return (
    <div style={grid}>
      {items.slice(0, 6).map(item => (
        <ProductView
          key={item.slug}
          product={{
            slug: item.slug,
            href: `/products/${encodeURIComponent(item.slug)}`,
            name: item.productName,
            price: priceLabel(item.priceWithTax, item.currencyCode),
            image: item.productAsset?.preview ? assetUrl(item.productAsset.preview, 320) : null,
            inStock: item.inStock !== false,
          }}
        />
      ))}
    </div>
  );
}

function ProductDetail({ product }: { product?: Product | null }) {
  if (!product?.slug) return null;
  const prices = (product.variants ?? []).map(variant => variant.priceWithTax);
  const currency = product.variants?.[0]?.currencyCode ?? 'USD';
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return (
    <div style={grid}>
      <ProductView
        product={{
          slug: product.slug,
          href: `/products/${encodeURIComponent(product.slug)}`,
          name: product.name,
          price: prices.length ? (low === high ? formatMoney(low, currency) : `${formatMoney(low, currency)} – ${formatMoney(high, currency)}`) : '',
          image: product.featuredAsset?.preview ? assetUrl(product.featuredAsset.preview, 320) : null,
          inStock: (product.variants ?? []).some(variant => variant.stockLevel !== 'OUT_OF_STOCK'),
        }}
      />
    </div>
  );
}

function CartResult({ cart, changed }: { cart?: Cart | null; changed: boolean }) {
  // The assistant changed the cart on the server; the design's cart shows it.
  useEffect(() => {
    if (changed) void refreshCart();
  }, [changed]);
  if (!cart || typeof cart.totalQuantity !== 'number') return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '8px 0', padding: 12, border: '1px solid currentColor', borderColor: 'color-mix(in srgb, currentColor 15%, transparent)', borderRadius: 8, fontSize: 14 }}>
      <div style={{ flex: 1 }}>
        <p style={{ margin: 0, fontWeight: 500 }}>
          {cart.totalQuantity} item{cart.totalQuantity === 1 ? '' : 's'} in your cart
        </p>
        {typeof cart.subTotalWithTax === 'number' && cart.currencyCode ? <p style={{ margin: 0, opacity: 0.7 }}>Subtotal {formatMoney(cart.subTotalWithTax, cart.currencyCode)}</p> : null}
      </div>
      <button type="button" onClick={openCart} style={{ font: 'inherit', padding: '4px 10px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', cursor: 'pointer' }}>
        View cart
      </button>
    </div>
  );
}

function Pending({ label }: { label: string }) {
  return <p style={{ margin: '8px 0', fontSize: 14, opacity: 0.7 }}>{label}</p>;
}

function ToolCard({ input, result, done }: { input: unknown; result: unknown; done: boolean }) {
  const field = rootField(input);
  if (!field || !(field in PENDING)) return null;
  if (!done) return <Pending label={PENDING[field]} />;
  const data = dataOf(result);
  if (field === 'search') return <ProductResults items={(data?.search as { items?: SearchItem[] } | undefined)?.items} />;
  if (field === 'product') return <ProductDetail product={data?.product as Product | null | undefined} />;
  return <CartResult cart={data?.[field] as Cart | null | undefined} changed={CART_CHANGES.has(field)} />;
}

function findTool(groups: Record<string, StreamGroup>, toolCallId: string | undefined): ToolCall | undefined {
  if (!toolCallId) return undefined;
  for (const group of Object.values(groups)) {
    const match = group.tools.find(tool => tool.toolUseId === toolCallId);
    if (match) return match;
  }
  return undefined;
}

function recipeOf(input: unknown, result: unknown): { title: string; description?: string } {
  const name = (input as { name?: unknown } | null)?.name;
  const fallback = { title: typeof name === 'string' ? name : 'a recipe' };
  try {
    const body = typeof result === 'string' ? JSON.parse(result) : result;
    const skill = (body as { skill?: { title?: unknown; description?: unknown } } | null)?.skill;
    return typeof skill?.title === 'string' ? { title: skill.title, description: typeof skill.description === 'string' ? skill.description : undefined } : fallback;
  } catch {
    return fallback;
  }
}

function RecipeStep({ toolCallId, input, result, done }: { toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
  const { groups } = useActivity();
  const fromActivity = findTool(groups, toolCallId);
  const raw = fromActivity?.toolResult ?? (typeof result === 'string' ? result : undefined);
  const recipe = recipeOf(input, result);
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
  );
}

const anyParameters = z.record(z.string(), z.unknown());

function useStoreToolCard(name: string) {
  useRenderTool({ name, parameters: anyParameters, render: ({ status, parameters, result }) => <ToolCard input={parameters} result={result} done={status === 'complete'} /> }, []);
}

/** Cards for what the assistant does in the store: products it found, the cart it changed, recipes it read. */
export function AssistantToolCards() {
  useStoreToolCard('shopper___run_query');
  useStoreToolCard('shopper___run_mutation');
  useRenderTool(
    {
      name: RECIPE_TOOL,
      parameters: anyParameters,
      render: ({ status, parameters, result, toolCallId }) => <RecipeStep toolCallId={toolCallId} input={parameters} result={result} done={status === 'complete'} />,
    },
    [],
  );
  return null;
}

function TimelineCard({ tool }: ToolRendererProps) {
  return <ToolCard input={tool.toolInput} result={tool.toolResult} done={tool.status !== 'running'} />;
}

export const assistantToolRenderers: ToolRenderers = Object.fromEntries(STORE_TOOLS.map(name => [name, TimelineCard]));
