import { useEffect, useState } from 'react';
import { isPreview } from '../config.js';
import { shopRequest } from '../shop/client.js';

/** The signed-in shopper, as much as a design needs to greet them. */
export type Shopper = { id: string; firstName: string };

const ACTIVE_CUSTOMER = 'query KitShopper { activeCustomer { id firstName } }';

let loading: Promise<Shopper | null> | null = null;

/** The signed-in shopper, or null for guests (always null in a design's preview). Asked once per page load. */
export function loadShopper(): Promise<Shopper | null> {
  if (isPreview()) return Promise.resolve(null);
  loading ??= shopRequest<{ activeCustomer: Shopper | null }>(ACTIVE_CUSTOMER)
    .then(data => data.activeCustomer)
    .catch(() => {
      loading = null;
      return null;
    });
  return loading;
}

/** The signed-in shopper: undefined while it's being asked, null for guests. */
export function useShopper(): Shopper | null | undefined {
  const [shopper, setShopper] = useState<Shopper | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void loadShopper().then(found => {
      if (current) setShopper(found);
    });
    return () => {
      current = false;
    };
  }, []);
  return shopper;
}
