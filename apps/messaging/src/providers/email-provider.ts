/**
 * The email provider port. There is one provider in production (Mailgun); the port exists so local development and
 * tests run without it (`local` delivers to Mailpit) and so moving provider would be one adapter file. Adapters are
 * chosen by EMAIL_PROVIDER in `router.ts`, like the picture providers in commerce.
 */

export interface DnsRecord {
  type: 'TXT' | 'CNAME' | 'MX';
  host: string;
  value: string;
  priority?: number;
  valid: boolean;
}

export interface ProviderDomain {
  name: string;
  verified: boolean;
  /** Records for sending (SPF, DKIM, tracking). */
  records: DnsRecord[];
}

/** A store's own space at the provider: a Mailgun subaccount on Enterprise, nothing on Scale. */
export interface Tenant {
  store: string | null;
  subaccount: string | null;
}

export interface OutgoingEmail {
  /** The sending domain registered with the provider, such as fahmee-bakery.mail.endofszn.com. */
  domain: string;
  from: { name: string; address: string };
  to: string;
  replyTo?: string | null;
  subject: string;
  html: string;
  text: string;
  /** Extra headers, such as List-Unsubscribe. */
  headers?: Record<string, string>;
  /** Labels for the provider's own reports. */
  tags: string[];
  /** Comes back on every event about this email: how a webhook finds its delivery. */
  variables: Record<string, string>;
  /** Accepted and recorded, never delivered. */
  testMode: boolean;
  tenant: Tenant;
}

export interface ProviderEvent {
  kind: 'delivered' | 'deferred' | 'bounced' | 'complained' | 'opened' | 'clicked' | 'unsubscribed';
  /** Our delivery id, from the email's variables. */
  deliveryId: string | null;
  providerMessageId: string | null;
  recipient: string;
  domain: string | null;
  at: Date;
  detail: string | null;
  /** Deduplicates retried webhooks. */
  eventId: string;
}

/**
 * Why a call failed. `transient` is retried by the queue; `permanent` marks the delivery failed; `refused` means the
 * provider won't send to this address (suppressed there).
 */
export class ProviderError extends Error {
  constructor(
    readonly kind: 'transient' | 'permanent' | 'refused',
    message: string,
  ) {
    super(message);
  }
}

export interface EmailProvider {
  readonly name: string;
  /** Creates the store's subaccount where the provider has them; returns the tenant to pass on every call. */
  tenant(store: string | null, existing: string | null): Promise<Tenant>;
  addDomain(name: string, tenant: Tenant): Promise<ProviderDomain>;
  verifyDomain(name: string, tenant: Tenant): Promise<ProviderDomain>;
  removeDomain(name: string, tenant: Tenant): Promise<void>;
  /** Points the domain's delivery, open, click, bounce, complaint and unsubscribe events at our webhook. */
  registerWebhooks(domain: string, url: string, tenant: Tenant): Promise<void>;
  send(email: OutgoingEmail): Promise<{ providerMessageId: string }>;
  suppress(domain: string, address: string, reason: 'bounce' | 'complaint' | 'unsubscribe', tenant: Tenant): Promise<void>;
  /** Checks a webhook really came from the provider, then reads it. Returns null for events we don't use. */
  parseWebhook(body: unknown): ProviderEvent | null;
}
