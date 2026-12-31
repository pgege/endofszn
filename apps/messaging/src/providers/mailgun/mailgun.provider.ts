import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config';
import { ProviderError, type DnsRecord, type EmailProvider, type OutgoingEmail, type ProviderDomain, type ProviderEvent, type Tenant } from '../email-provider';

/** The Mailgun events we register for, by their webhook ids. */
const WEBHOOKS = ['delivered', 'opened', 'clicked', 'unsubscribed', 'complained', 'permanent_fail', 'temporary_fail'] as const;
/** A webhook older than this is refused, so a captured one can't be replayed later. */
const WEBHOOK_MAX_AGE_SECONDS = 300;

interface MailgunRecord {
  record_type: string;
  name: string;
  value: string;
  priority?: string;
  valid?: string;
}

interface MailgunDomainResponse {
  domain: { name: string; state: string };
  sending_dns_records?: MailgunRecord[];
}

/**
 * Mailgun, through its REST API with the account's API key. On Scale every store's domains live in our account; on
 * Enterprise each store is a subaccount and every call is made on its behalf (`X-Mailgun-On-Behalf-Of`).
 */
export class MailgunProvider implements EmailProvider {
  readonly name = 'mailgun';

  constructor(
    private readonly apiKey = config.mailgun.apiKey,
    private readonly signingKey = config.mailgun.webhookSigningKey,
    private readonly base = config.mailgun.apiBase,
    private readonly useSubaccounts = config.mailgun.subaccounts,
  ) {}

  async tenant(store: string | null, existing: string | null): Promise<Tenant> {
    if (!store || !this.useSubaccounts) return { store, subaccount: null };
    if (existing) return { store, subaccount: existing };
    const body = await this.call<{ subaccount: { id: string } }>('POST', '/v5/accounts/subaccounts', { name: store }, null);
    return { store, subaccount: body.subaccount.id };
  }

  async addDomain(name: string, tenant: Tenant): Promise<ProviderDomain> {
    try {
      return domainOf(await this.call<MailgunDomainResponse>('POST', '/v4/domains', { name, web_scheme: 'https', dkim_key_size: '2048' }, tenant));
    } catch (error) {
      // Creating a domain twice (a retried job) returns 400; read the existing one instead.
      if (error instanceof ProviderError && error.kind === 'permanent' && /already exists/i.test(error.message)) {
        return domainOf(await this.call<MailgunDomainResponse>('GET', `/v4/domains/${encodeURIComponent(name)}`, null, tenant));
      }
      throw error;
    }
  }

  async verifyDomain(name: string, tenant: Tenant): Promise<ProviderDomain> {
    return domainOf(await this.call<MailgunDomainResponse>('PUT', `/v4/domains/${encodeURIComponent(name)}/verify`, null, tenant));
  }

  async removeDomain(name: string, tenant: Tenant): Promise<void> {
    try {
      await this.call('DELETE', `/v3/domains/${encodeURIComponent(name)}`, null, tenant);
    } catch (error) {
      if (!(error instanceof ProviderError && /not found/i.test(error.message))) throw error;
    }
  }

  async registerWebhooks(domain: string, url: string, tenant: Tenant): Promise<void> {
    for (const id of WEBHOOKS) {
      try {
        await this.call('POST', `/v3/domains/${encodeURIComponent(domain)}/webhooks`, { id, url }, tenant);
      } catch (error) {
        if (!(error instanceof ProviderError && /already exists/i.test(error.message))) throw error;
        await this.call('PUT', `/v3/domains/${encodeURIComponent(domain)}/webhooks/${id}`, { url }, tenant);
      }
    }
  }

  async send(email: OutgoingEmail): Promise<{ providerMessageId: string }> {
    const form = new FormData();
    form.append('from', `${quoteName(email.from.name)} <${email.from.address}>`);
    form.append('to', email.to);
    form.append('subject', email.subject);
    form.append('html', email.html);
    form.append('text', email.text);
    if (email.replyTo) form.append('h:Reply-To', email.replyTo);
    for (const [name, value] of Object.entries(email.headers ?? {})) form.append(`h:${name}`, value);
    for (const tag of email.tags.slice(0, 3)) form.append('o:tag', tag);
    for (const [name, value] of Object.entries(email.variables)) form.append(`v:${name}`, value);
    form.append('o:tracking', 'yes');
    if (email.testMode) form.append('o:testmode', 'yes');
    const body = await this.call<{ id: string }>('POST', `/v3/${encodeURIComponent(email.domain)}/messages`, form, email.tenant);
    return { providerMessageId: body.id.replace(/^<|>$/g, '') };
  }

  async suppress(domain: string, address: string, reason: 'bounce' | 'complaint' | 'unsubscribe', tenant: Tenant): Promise<void> {
    const list = { bounce: 'bounces', complaint: 'complaints', unsubscribe: 'unsubscribes' }[reason];
    await this.call('POST', `/v3/${encodeURIComponent(domain)}/${list}`, { address }, tenant);
  }

  parseWebhook(body: unknown): ProviderEvent | null {
    const input = body as { signature?: { timestamp?: string; token?: string; signature?: string }; 'event-data'?: Record<string, any> };
    if (!this.verifySignature(input.signature)) throw new ProviderError('refused', 'The webhook signature is not valid');
    const data = input['event-data'];
    if (!data) return null;
    const kind = eventKind(String(data.event), String(data.severity ?? ''));
    if (!kind) return null;
    const status = data['delivery-status'] as { description?: string; message?: string; code?: number } | undefined;
    return {
      kind,
      deliveryId: (data['user-variables']?.delivery as string | undefined) ?? null,
      providerMessageId: (data.message?.headers?.['message-id'] as string | undefined) ?? null,
      recipient: String(data.recipient ?? '').toLowerCase(),
      domain: (data['recipient-domain'] as string | undefined) ?? null,
      at: new Date(Number(data.timestamp) * 1000),
      detail: status?.description || status?.message || (data.reason as string | undefined) || null,
      eventId: String(data.id ?? `${data.event}:${data.timestamp}:${data.recipient}`),
    };
  }

  /** Mailgun signs `timestamp + token` with the account's webhook signing key (HMAC-SHA256, hex). */
  verifySignature(signature: { timestamp?: string; token?: string; signature?: string } | undefined): boolean {
    if (!signature?.timestamp || !signature.token || !signature.signature || !this.signingKey) return false;
    if (Math.abs(Date.now() / 1000 - Number(signature.timestamp)) > WEBHOOK_MAX_AGE_SECONDS) return false;
    const expected = Buffer.from(createHmac('sha256', this.signingKey).update(signature.timestamp + signature.token).digest('hex'));
    const given = Buffer.from(signature.signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private async call<T>(method: string, path: string, body: Record<string, string> | FormData | null, tenant: Tenant | null): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Basic ${Buffer.from(`api:${this.apiKey}`).toString('base64')}` };
    if (tenant?.subaccount) headers['X-Mailgun-On-Behalf-Of'] = tenant.subaccount;
    let payload: FormData | undefined;
    if (body instanceof FormData) payload = body;
    else if (body) {
      payload = new FormData();
      for (const [name, value] of Object.entries(body)) payload.append(name, value);
    }
    const response = await fetch(`${this.base}${path}`, { method, headers, body: payload, signal: AbortSignal.timeout(20_000) }).catch(error => {
      throw new ProviderError('transient', `Mailgun didn't answer: ${(error as Error).message}`);
    });
    const text = await response.text();
    if (!response.ok) {
      const message = (() => {
        try {
          return (JSON.parse(text) as { message?: string }).message ?? text;
        } catch {
          return text;
        }
      })();
      const kind = response.status === 429 || response.status >= 500 ? 'transient' : 'permanent';
      throw new ProviderError(kind, `Mailgun ${method} ${path.replace(/\/[^/]+@[^/]+/, '/…')} answered ${response.status}: ${message.slice(0, 300)}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }
}

function domainOf(body: MailgunDomainResponse): ProviderDomain {
  return {
    name: body.domain.name,
    verified: body.domain.state === 'active',
    records: (body.sending_dns_records ?? []).map(
      (record): DnsRecord => ({
        type: record.record_type.toUpperCase() as DnsRecord['type'],
        host: record.name,
        value: record.value,
        ...(record.priority ? { priority: Number(record.priority) } : {}),
        valid: record.valid === 'valid',
      }),
    ),
  };
}

function eventKind(event: string, severity: string): ProviderEvent['kind'] | null {
  switch (event) {
    case 'delivered':
    case 'opened':
    case 'clicked':
    case 'complained':
    case 'unsubscribed':
      return event;
    case 'failed':
      return severity === 'temporary' ? 'deferred' : 'bounced';
    default:
      return null;
  }
}

/** A display name, quoted when it has characters that would break the From header. */
function quoteName(name: string): string {
  const clean = name.replace(/[\r\n]/g, ' ').trim();
  return /[",;:<>@()[\]\\]/.test(clean) ? `"${clean.replace(/["\\]/g, '\\$&')}"` : clean;
}
