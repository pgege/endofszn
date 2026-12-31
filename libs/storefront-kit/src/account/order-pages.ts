import { useCallback, useState } from 'react';
import { getKitConfig } from '../config.js';
import { shopRequest } from '../shop/client.js';
import { loadShopper } from './shopper.js';

const CREATE_ORDERS_LINK = 'mutation KitOrdersLink($returnUrl: String) { createOrdersLink(returnUrl: $returnUrl) { url } }';

function checkoutHostPath(path: string): string {
  const config = getKitConfig();
  return config.checkoutOrigin ? `${config.checkoutOrigin}/${encodeURIComponent(config.store)}${path}` : path;
}

/** EndofSzn's Find my order page for this store: an order's status from its code and email, no sign-in needed. */
export function findOrderUrl(): string {
  return checkoutHostPath('/orders/find');
}

/**
 * Where a shopper's orders are: EndofSzn's pages on the checkout host. A signed-in shopper gets a one-time link that
 * carries their sign-in there; a guest gets Find my order.
 */
export async function ordersUrl(returnUrl?: string): Promise<string> {
  if (!(await loadShopper())) return findOrderUrl();
  const { createOrdersLink } = await shopRequest<{ createOrdersLink: { url: string } }>(CREATE_ORDERS_LINK, { returnUrl: returnUrl ?? null });
  return createOrdersLink.url;
}

/** Opens the shopper's orders (Find my order for guests), coming back to this page. */
export function useOrders() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      window.location.assign(await ordersUrl(window.location.href));
    } catch (caught) {
      setError((caught as Error).message);
      setPending(false);
    }
  }, []);
  return { open, pending, error };
}
