import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { OrderLine } from '../shop/types.js';
import { addToCart, adjustCartLine, cartSnapshot, closeCart, ensureCartLoaded, openCart, refreshCart, removeCartLine, serverCartSnapshot, subscribeCart } from './store.js';

export function useCart() {
  const state = useSyncExternalStore(subscribeCart, cartSnapshot, serverCartSnapshot);
  useEffect(() => ensureCartLoaded(), []);
  const order = state.order;
  return {
    order,
    lines: order?.lines ?? [],
    totalQuantity: order?.totalQuantity ?? 0,
    subTotal: order?.subTotalWithTax ?? 0,
    total: order?.totalWithTax ?? 0,
    currencyCode: order?.currencyCode ?? null,
    loading: state.loading,
    error: state.error,
    isOpen: state.open,
    open: openCart,
    close: closeCart,
    refresh: refreshCart,
  };
}

export function useAddToCart(options: { openCart?: boolean } = {}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = useCallback(
    async (productVariantId: string, quantity = 1, productId?: string) => {
      setPending(true);
      setError(null);
      try {
        const order = await addToCart(productVariantId, quantity, productId);
        if (options.openCart !== false) openCart();
        return order;
      } catch (caught) {
        setError((caught as Error).message);
        return null;
      } finally {
        setPending(false);
      }
    },
    [options.openCart],
  );
  return { add, pending, error };
}

export function useCartActions() {
  return { adjust: adjustCartLine, remove: removeCartLine };
}

export function variantLabel(line: OrderLine): string {
  return [...line.productVariant.options]
    .sort((a, b) => Number(a.groupId) - Number(b.groupId))
    .map(option => option.name)
    .join(' / ');
}
