import { useEffect, useState, type ReactNode } from 'react';
import { CONFIG_META, getKitConfig, publicConfig } from './config.js';
import { ConsentProvider, PageViews, useConsent } from './analytics/consent.js';
import { notCounted } from './analytics/tracker.js';
import { ContentProvider } from './content/context.js';
import type { ContentSchema } from './content/define.js';
import type { KitData } from './loaders.js';
import { PreviewBridge } from './preview/bridge.js';
import { shopRequest } from './shop/client.js';

const STOREFRONT_ANALYTICS = 'query KitAnalytics { storefrontAnalytics { consentRequired } }';

function ConsentSlot({ children }: { children?: ReactNode }) {
  const { asking } = useConsent();
  return asking ? <>{children}</> : null;
}

export function KitRoot({ data, content, consent, children }: { data?: KitData; content: ContentSchema; consent?: ReactNode; children: ReactNode }) {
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
      <ContentProvider schema={content} stored={data?.content}>
        <ConsentProvider required={consentRequired}>
          <PageViews />
          <PreviewBridge />
          {children}
          <ConsentSlot>{consent}</ConsentSlot>
        </ConsentProvider>
      </ContentProvider>
    </>
  );
}
