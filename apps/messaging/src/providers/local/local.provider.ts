import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createTransport, type Transporter } from 'nodemailer';
import { config } from '../../config';
import { ProviderError, type EmailProvider, type OutgoingEmail, type ProviderDomain, type ProviderEvent, type Tenant } from '../email-provider';

/**
 * Local development and tests: every email goes to Mailpit (http://localhost:8025), domains are verified at once and
 * nothing is published. Its webhooks are signed with the internal key, so checks can play a delivery, a bounce or a
 * complaint through the same path Mailgun's take. Production refuses to start with it.
 */
export class LocalProvider implements EmailProvider {
  readonly name = 'local';
  private transport: Transporter | null = null;

  async tenant(store: string | null): Promise<Tenant> {
    return { store, subaccount: null };
  }

  async addDomain(name: string): Promise<ProviderDomain> {
    return this.domain(name);
  }

  async verifyDomain(name: string): Promise<ProviderDomain> {
    return this.domain(name);
  }

  async removeDomain(): Promise<void> {}

  async registerWebhooks(): Promise<void> {}

  async send(email: OutgoingEmail): Promise<{ providerMessageId: string }> {
    this.transport ??= createTransport({ host: config.localSmtp.host, port: config.localSmtp.port, secure: false, ignoreTLS: true });
    const messageId = `${randomUUID()}@${email.domain}`;
    try {
      await this.transport.sendMail({
        messageId: `<${messageId}>`,
        from: { name: email.from.name, address: email.from.address },
        to: email.to,
        replyTo: email.replyTo ?? undefined,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: { ...email.headers, 'X-Messaging-Tags': email.tags.join(','), 'X-Messaging-Delivery': email.variables.delivery ?? '', ...(email.testMode ? { 'X-Messaging-Test-Mode': 'yes' } : {}) },
      });
    } catch (error) {
      throw new ProviderError('transient', `Mailpit didn't accept the email: ${(error as Error).message}`);
    }
    return { providerMessageId: messageId };
  }

  async suppress(): Promise<void> {}

  parseWebhook(body: unknown): ProviderEvent | null {
    const input = body as { event?: Omit<ProviderEvent, 'at'> & { at: string }; signature?: string };
    if (!input.event || !input.signature) throw new ProviderError('refused', 'The webhook signature is not valid');
    const expected = Buffer.from(LocalProvider.sign(input.event));
    const given = Buffer.from(input.signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new ProviderError('refused', 'The webhook signature is not valid');
    return { ...input.event, at: new Date(input.event.at) };
  }

  /** How checks sign a local webhook. */
  static sign(event: unknown): string {
    return createHmac('sha256', config.internalKey).update(JSON.stringify(event)).digest('hex');
  }

  private domain(name: string): ProviderDomain {
    return { name, verified: true, records: [{ type: 'TXT', host: name, value: 'v=spf1 -all (local: nothing is published)', valid: true }] };
  }
}
