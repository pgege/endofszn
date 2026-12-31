import { config, type ProviderName } from '../config';
import { ProviderError, type EmailProvider, type ProviderDomain, type Tenant } from './email-provider';
import { LocalProvider } from './local/local.provider';
import { MailgunProvider } from './mailgun/mailgun.provider';

/** Email is off: every send is refused with a reason people can act on. */
class NoProvider implements EmailProvider {
  readonly name = 'none';
  private refuse(): never {
    throw new ProviderError('permanent', 'Email sending is switched off on this server (EMAIL_PROVIDER=none)');
  }
  async tenant(store: string | null): Promise<Tenant> {
    return { store, subaccount: null };
  }
  async addDomain(): Promise<ProviderDomain> {
    this.refuse();
  }
  async verifyDomain(): Promise<ProviderDomain> {
    this.refuse();
  }
  async removeDomain() {}
  async registerWebhooks() {}
  async send(): Promise<{ providerMessageId: string }> {
    this.refuse();
  }
  async suppress() {}
  parseWebhook(): null {
    return null;
  }
}

export const EMAIL_PROVIDERS: Record<ProviderName, () => EmailProvider> = {
  mailgun: () => new MailgunProvider(),
  local: () => new LocalProvider(),
  none: () => new NoProvider(),
};

/** The provider EMAIL_PROVIDER names (local by default). */
export function emailProvider(): EmailProvider {
  const make = EMAIL_PROVIDERS[config.provider];
  if (!make) throw new Error(`Unknown EMAIL_PROVIDER "${config.provider}"; use mailgun, local or none`);
  return make();
}
