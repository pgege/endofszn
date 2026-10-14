import { Injectable } from '@nestjs/common';

@Injectable()
export class GatewayTokenService {
  private cached?: { token: string; expiresAt: number };
  private pending?: Promise<string>;

  get enabled(): boolean {
    return !!process.env.GATEWAY_M2M_TOKEN_URL;
  }

  async token(): Promise<string> {
    const minimumLife = 65 * 60 * 1000;
    if (this.cached && this.cached.expiresAt - Date.now() > minimumLife) {
      return this.cached.token;
    }
    this.pending ??= this.fetchToken().finally(() => (this.pending = undefined));
    return this.pending;
  }

  private async fetchToken(): Promise<string> {
    const clientId = process.env.GATEWAY_M2M_CLIENT_ID ?? '';
    const clientSecret = process.env.GATEWAY_M2M_CLIENT_SECRET ?? '';
    const body = new URLSearchParams({ grant_type: 'client_credentials' });
    if (process.env.GATEWAY_M2M_SCOPE) body.set('scope', process.env.GATEWAY_M2M_SCOPE);
    const res = await fetch(process.env.GATEWAY_M2M_TOKEN_URL!, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`Could not get a gateway token (${res.status})`);
    }
    const { access_token, expires_in } = (await res.json()) as { access_token: string; expires_in: number };
    this.cached = { token: access_token, expiresAt: Date.now() + expires_in * 1000 };
    return access_token;
  }
}
