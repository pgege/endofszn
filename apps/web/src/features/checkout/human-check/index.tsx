import { ComponentType, lazy, LazyExoticComponent, Suspense } from 'react';

/** What the store asked for after repeated declined cards: a check from this provider, shown with this key. */
export type HumanCheckRequest = { provider: string; siteKey: string };

export type HumanCheckWidgetProps = {
  siteKey: string;
  onToken: (token: string | null) => void;
};

/**
 * One widget per provider commerce can be set up with (`HUMAN_CHECK_PROVIDER`), loaded only when a check is asked
 * for. Removing a provider is deleting its file and its line here.
 */
const WIDGETS: Record<
  string,
  LazyExoticComponent<ComponentType<HumanCheckWidgetProps>>
> = {
  turnstile: lazy(() => import('./turnstile')),
};

export function HumanCheck({
  request,
  onToken,
}: {
  request: HumanCheckRequest;
  onToken: (token: string | null) => void;
}) {
  const Widget = WIDGETS[request.provider];
  if (!Widget) {
    return (
      <p className="text-destructive text-sm">
        This check can’t be shown here. Please contact the store.
      </p>
    );
  }
  return (
    <Suspense
      fallback={
        <p className="text-muted-foreground text-sm">Loading the check…</p>
      }
    >
      <Widget siteKey={request.siteKey} onToken={onToken} />
    </Suspense>
  );
}
