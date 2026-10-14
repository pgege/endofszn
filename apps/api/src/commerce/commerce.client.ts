import { BadGatewayException, HttpException, Injectable, NotFoundException } from '@nestjs/common';

export interface ShopperSession {
  token: string;
  store: string;
  customerId: string;
  email: string;
  firstName: string;
}

const SESSION_CACHE_MS = 60_000;

@Injectable()
export class CommerceClient {
  private readonly base = (process.env.COMMERCE_URL ?? 'http://localhost:3101').replace(/\/$/, '');
  private readonly sessions = new Map<string, { session: ShopperSession | null; expires: number }>();

  async storefront(params: { host?: string; store?: string }): Promise<unknown> {
    const query = new URLSearchParams();
    if (params.host) query.set('host', params.host);
    if (params.store) query.set('store', params.store);
    const res = await this.fetch(`/api/commerce/storefront?${query}`);
    if (res.status === 404) {
      throw new NotFoundException('No storefront is configured for this host');
    }
    if (!res.ok) {
      throw new BadGatewayException('The commerce service could not resolve the storefront');
    }
    return res.json();
  }

  async session(token: string): Promise<ShopperSession | null> {
    const cached = this.sessions.get(token);
    if (cached && cached.expires > Date.now()) {
      return cached.session;
    }
    const res = await this.fetch('/api/commerce/session', { authorization: `Bearer ${token}` });
    if (!res.ok && res.status !== 401 && res.status !== 403) {
      throw new BadGatewayException('The commerce service could not check the session');
    }
    const body = res.ok
      ? ((await res.json()) as { store: string; customer_id: string; email: string; first_name: string })
      : null;
    const session = body
      ? { token, store: body.store, customerId: body.customer_id, email: body.email, firstName: body.first_name }
      : null;
    this.sessions.set(token, { session, expires: Date.now() + SESSION_CACHE_MS });
    return session;
  }

  async provisionMerchant(body: unknown): Promise<{ code: string; storefrontUrl: string }> {
    const res = await fetch(`${this.base}/internal/merchants`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
      },
      body: JSON.stringify(body),
    });
    if (res.status === 400 || res.status === 409) {
      const { message } = (await res.json()) as { message?: string };
      throw new HttpException(message ?? 'The store could not be created', res.status);
    }
    if (!res.ok) {
      throw new BadGatewayException('The commerce service could not create the store');
    }
    return (await res.json()) as { code: string; storefrontUrl: string };
  }

  private fetch(path: string, headers: Record<string, string> = {}) {
    return fetch(`${this.base}${path}`, { headers: { accept: 'application/json', ...headers } });
  }
}
