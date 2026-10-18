import { useEffect, useState, type ReactNode } from 'react';
import { CONFIG_META, getKitConfig, publicConfig } from './config.js';
import { ConsentProvider, PageViews, useConsent } from './analytics/consent.js';
import { notCounted } from './analytics/tracker.js';
import type { KitData } from './loaders.js';
import { PreviewBridge } from './preview/bridge.js';
import { shopRequest } from './shop/client.js';

const STOREFRONT_ANALYTICS = 'query KitAnalytics { storefrontAnalytics { consentRequired } }';

function ConsentSlot({ children }: { children?: ReactNode }) {
  const { asking } = useConsent();
  return asking ? <>{children}</> : null;
}

export function KitRoot({ data, consent, children }: { data?: KitData; consent?: ReactNode; children: ReactNode }) {
  const [consentRequired, setConsentRequired] = useState<boolean | null>(null);

  useEffect(() => {
    if (notCounted()) return;
    shopRequest<{ storefrontAnalytics: { consentRequired: boolean } }>(STOREFRONT_ANALYTICS)
      .then(result => setConsentRequired(result.storefrontAnalytics.consentRequired))
      .catch(() => setConsentRequired(true));
  }, []);

  return (
    <>
      <meta name={CONFIG_META} content={JSON.stringify(data?.config ?? publicConfig(getKitConfig()))} />
      <ConsentProvider required={consentRequired}>
        <PageViews />
        <PreviewBridge />
        {children}
        <ConsentSlot>{consent}</ConsentSlot>
      </ConsentProvider>
    </>
  );
}
