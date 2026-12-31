/**
 * A check that the shopper is a person, asked for only after repeated declined cards (card testing). One adapter per
 * provider, chosen by `HUMAN_CHECK_PROVIDER` (`none` by default); the storefront has a matching widget per provider
 * (`apps/web/src/features/checkout/human-check`). Removing a provider is deleting its adapter here and there.
 */
export interface HumanCheckProvider {
  /** The name the storefront picks its widget by. */
  readonly name: string;
  /** The public key the widget is shown with. */
  readonly siteKey: string;
  /** Whether the token the widget gave proves a person, for this shopper's address. False when it can't be checked. */
  verify(token: string, remoteAddress: string | undefined): Promise<boolean>;
}
