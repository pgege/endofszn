import { track } from '../analytics/tracker.js';
import { shopRequest, unwrap } from '../shop/client.js';
import type { Order } from '../shop/types.js';

const ORDER = `
  id code state totalQuantity subTotalWithTax shippingWithTax totalWithTax currencyCode
  lines {
    id quantity unitPriceWithTax linePriceWithTax
    featuredAsset { id preview focalPoint { x y } }
    productVariant { id name sku product { slug name } options { name groupId } }
  }
`;
const RESULT = `__typename ... on Order { ${ORDER} } ... on ErrorResult { errorCode message }`;

export type CartState = { order: Order | null; loading: boolean; error: string | null; open: boolean };

let state: CartState = { order: null, loading: false, error: null, open: false };
let loaded = false;
const listeners = new Set<() => void>();

function set(next: Partial<CartState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function subscribeCart(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function cartSnapshot(): CartState {
  return state;
}

const SERVER_STATE: CartState = { order: null, loading: false, error: null, open: false };

export function serverCartSnapshot(): CartState {
  return SERVER_STATE;
}

export async function refreshCart(): Promise<Order | null> {
  loaded = true;
  set({ loading: true, error: null });
  try {
    const { activeOrder } = await shopRequest<{ activeOrder: Order | null }>(`query KitActiveOrder { activeOrder { ${ORDER} } }`);
    set({ order: activeOrder, loading: false });
    return activeOrder;
  } catch (error) {
    set({ loading: false, error: (error as Error).message });
    return null;
  }
}

export function ensureCartLoaded(): void {
  if (!loaded && typeof window !== 'undefined') void refreshCart();
}

async function mutate(document: string, field: string, variables: Record<string, unknown>): Promise<Order> {
  set({ loading: true, error: null });
  try {
    const result = await shopRequest<Record<string, Order>>(document, variables);
    const order = unwrap(result[field] as Order & { errorCode?: string; message?: string });
    set({ order, loading: false });
    return order;
  } catch (error) {
    set({ loading: false, error: (error as Error).message });
    throw error;
  }
}

export async function addToCart(productVariantId: string, quantity = 1, productId?: string): Promise<Order> {
  const order = await mutate(
    `mutation KitAddItem($productVariantId: ID!, $quantity: Int!) { addItemToOrder(productVariantId: $productVariantId, quantity: $quantity) { ${RESULT} } }`,
    'addItemToOrder',
    { productVariantId, quantity },
  );
  track('add_to_cart', { productId });
  return order;
}

export function adjustCartLine(orderLineId: string, quantity: number): Promise<Order> {
  return mutate(
    `mutation KitAdjustLine($orderLineId: ID!, $quantity: Int!) { adjustOrderLine(orderLineId: $orderLineId, quantity: $quantity) { ${RESULT} } }`,
    'adjustOrderLine',
    { orderLineId, quantity },
  );
}

export function removeCartLine(orderLineId: string): Promise<Order> {
  return mutate(`mutation KitRemoveLine($orderLineId: ID!) { removeOrderLine(orderLineId: $orderLineId) { ${RESULT} } }`, 'removeOrderLine', { orderLineId });
}

export function openCart(): void {
  set({ open: true });
}

export function closeCart(): void {
  set({ open: false });
}
