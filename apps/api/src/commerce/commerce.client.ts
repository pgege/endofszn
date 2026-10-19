import { BadGatewayException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export interface ShopperSession {
  token: string;
  store: string;
  customerId: string;
  email: string;
  firstName: string;
}

export interface AdminSession {
  token: string;
  administratorId: string;
  name: string;
  store: string;
}

export type AssistantActor = 'merchant-assistant' | 'shopper-assistant';

export interface AssistantSessionRequest {
  session: string;
  actor: AssistantActor;
  conversation: string;
  store: string;
  runtime?: string;
}

export interface AssistantSession {
  token: string;
  expiresAt: number;
  store: string;
}

export interface ApprovalDecisionBody {
  owner: string;
  conversation: string;
  decision: 'approved' | 'denied' | 'skipped' | 'expired';
  scope?: string;
  reason?: string;
  input?: unknown;
}

const SESSION_CACHE_MS = 60_000;
const ASSISTANT_REUSE_MARGIN_MS = 2 * 60_000;
const MAX_ASSISTANT_SESSIONS = 5_000;

@Injectable()
export class CommerceClient {
  private readonly base = (process.env.COMMERCE_URL ?? 'http://localhost:3101').replace(/\/$/, '');
  private readonly sessions = new Map<string, { session: ShopperSession | null; expires: number }>();
  private readonly assistants = new Map<string, AssistantSession>();
  private readonly adminSessions = new Map<string, { session: AdminSession | null; expires: number }>();

  async adminSession(token: string, storeToken: string): Promise<AdminSession | null> {
    const key = `${token}\n${storeToken}`;
    const cached = this.adminSessions.get(key);
    if (cached && cached.expires > Date.now()) {
      return cached.session;
    }
    const res = await this.fetch('/api/commerce/admin-session', { authorization: `Bearer ${token}`, 'vendure-token': storeToken });
    if (!res.ok && ![400, 401, 403].includes(res.status)) {
      throw new BadGatewayException('The commerce service could not check the session');
    }
    const body = res.ok ? ((await res.json()) as { administrator_id: string; name: string; store: string }) : null;
    const session = body ? { token, administratorId: body.administrator_id, name: body.name, store: body.store } : null;
    if (this.adminSessions.size >= MAX_ASSISTANT_SESSIONS) {
      this.adminSessions.clear();
    }
    this.adminSessions.set(key, { session, expires: Date.now() + SESSION_CACHE_MS });
    return session;
  }

  async assistantSession(request: AssistantSessionRequest): Promise<AssistantSession> {
    const key = createHash('sha256')
      .update(JSON.stringify([request.session, request.actor, request.conversation, request.store]))
      .digest('hex');
    const cached = this.assistants.get(key);
    if (cached && cached.expiresAt - Date.now() > ASSISTANT_REUSE_MARGIN_MS) {
      return cached;
    }
    const res = await fetch(`${this.base}/internal/assistant-sessions`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
      },
      body: JSON.stringify(request),
    });
    if (res.status === 401 || res.status === 403) {
      throw new UnauthorizedException('Your session has expired. Sign in again');
    }
    if (!res.ok) {
      throw new BadGatewayException('The commerce service could not start the assistant session');
    }
    const body = (await res.json()) as { token: string; expiresAt: string; store: string };
    const issued = { token: body.token, expiresAt: Date.parse(body.expiresAt), store: body.store };
    if (this.assistants.size >= MAX_ASSISTANT_SESSIONS) {
      this.assistants.clear();
    }
    this.assistants.set(key, issued);
    return issued;
  }

  async decideApproval(request: string, body: ApprovalDecisionBody): Promise<void> {
    const res = await fetch(`${this.base}/internal/approvals/${encodeURIComponent(request)}/decision`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const reason = await res
        .json()
        .then((body: { message?: unknown }) => (typeof body?.message === 'string' ? body.message : null))
        .catch(() => null);
      throw new BadGatewayException(
        reason ? `Your answer wasn't recorded: ${reason}` : `Your answer wasn't recorded: the store service answered ${res.status}`,
      );
    }
  }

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

  private fetch(path: string, headers: Record<string, string> = {}) {
    return fetch(`${this.base}${path}`, { headers: { accept: 'application/json', ...headers } });
  }
}
