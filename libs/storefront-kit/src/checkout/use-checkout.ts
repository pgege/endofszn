import { useCallback, useState } from 'react';
import { getKitConfig } from '../config.js';
import { ShopApiError, shopRequest } from '../shop/client.js';

const CREATE_CHECKOUT_LINK = 'mutation KitCheckoutLink($returnUrl: String) { createCheckoutLink(returnUrl: $returnUrl) { url } }';

export async function checkoutUrl(returnUrl?: string): Promise<string> {
  const config = getKitConfig();
  try {
    const { createCheckoutLink } = await shopRequest<{ createCheckoutLink: { url: string } }>(CREATE_CHECKOUT_LINK, { returnUrl: returnUrl ?? null });
    return createCheckoutLink.url;
  } catch (error) {
    if (error instanceof ShopApiError && error.code !== 'GRAPHQL_VALIDATION_FAILED' && !/Cannot query field/.test(error.message)) throw error;
    return config.checkoutOrigin ? `${config.checkoutOrigin}/${config.store}/checkout` : '/checkout';
  }
}

export function useCheckout() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      window.location.assign(await checkoutUrl(window.location.href));
    } catch (caught) {
      setError((caught as Error).message);
      setPending(false);
    }
  }, []);
  return { start, pending, error };
}
