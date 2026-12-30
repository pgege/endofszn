/** The messaging service's settings, read once from the environment. */

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);

export type ProviderName = 'mailgun' | 'local' | 'none';

export const config = {
  port: Number(process.env.MESSAGING_PORT ?? 3104),
  host: process.env.MESSAGING_HOST ?? '0.0.0.0',
  /** prod, dev or local. Production refuses unsafe settings at startup. */
  environment: process.env.APP_ENV ?? 'local',
  internalKey: process.env.COMMERCE_INTERNAL_KEY ?? '',
  commerceUrl: (process.env.COMMERCE_URL ?? 'http://localhost:3101').replace(/\/$/, ''),
  /** Where dashboard links in emails point. */
  adminOrigin: (process.env.ADMIN_ORIGIN ?? 'http://admin.localhost:4210').replace(/\/$/, ''),
  /** This service's public address, for unsubscribe and confirm links and provider webhooks. */
  publicUrl: (process.env.MESSAGING_PUBLIC_URL ?? 'http://localhost:3104').replace(/\/$/, ''),
  /** BullMQ's key prefix; tests use their own so a running dev service never takes their jobs. */
  queuePrefix: process.env.MESSAGING_QUEUE_PREFIX ?? 'messaging',
  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6380),
    ...(process.env.REDIS_TLS === 'true' ? { tls: {} } : {}),
  },
  provider: (process.env.EMAIL_PROVIDER ?? 'local') as ProviderName,
  mailgun: {
    apiKey: process.env.MAILGUN_API_KEY ?? '',
    webhookSigningKey: process.env.MAILGUN_WEBHOOK_SIGNING_KEY ?? '',
    apiBase: (process.env.MAILGUN_API_BASE ?? 'https://api.mailgun.net').replace(/\/$/, ''),
    /** Mailgun Enterprise: a subaccount per store. */
    subaccounts: process.env.MAILGUN_SUBACCOUNTS === 'true',
  },
  /** Mailpit's SMTP port for the local provider. */
  localSmtp: { host: process.env.MAILPIT_HOST ?? 'localhost', port: Number(process.env.MAILPIT_SMTP_PORT ?? 1025) },
  /** EndofSzn's own sending domain; each store's platform domain is `<address>.<platformDomain>`. */
  platformDomain: (process.env.MESSAGING_PLATFORM_DOMAIN ?? 'mail.localhost').toLowerCase(),
  /** The Route 53 zone the platform domains' records go in. Empty locally, where nothing is published. */
  dnsZoneId: process.env.MESSAGING_DNS_ZONE_ID ?? '',
  /**
   * Outside production: the only addresses (or `@domain`s) real email is delivered to. Everything else goes in the
   * provider's test mode, so dev never emails a real person and fake addresses never bounce against our reputation.
   */
  deliverTo: list(process.env.MESSAGING_DELIVER_TO),
};

/** Settings production must never run with. */
export function checkConfig(): void {
  const problems: string[] = [];
  if (!config.internalKey) problems.push('COMMERCE_INTERNAL_KEY is not set');
  if (config.environment === 'prod') {
    if (config.provider !== 'mailgun') problems.push(`EMAIL_PROVIDER is "${config.provider}"; production sends only through mailgun`);
    if (config.deliverTo.length) problems.push('MESSAGING_DELIVER_TO is set; production delivers to everyone');
  }
  if (config.provider === 'mailgun' && (!config.mailgun.apiKey || !config.mailgun.webhookSigningKey)) problems.push('EMAIL_PROVIDER is mailgun but MAILGUN_API_KEY or MAILGUN_WEBHOOK_SIGNING_KEY is missing');
  if (problems.length) throw new Error(`The messaging service can't start: ${problems.join('; ')}`);
}

/** Whether real delivery to this address is allowed here (always in production; only allowlisted elsewhere). */
export function deliverable(address: string): boolean {
  if (config.environment === 'prod') return true;
  const lower = address.toLowerCase();
  return config.deliverTo.some(entry => (entry.startsWith('@') ? lower.endsWith(entry) : lower === entry));
}
