import { BadGatewayException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';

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
  /** The person's user id and email, for notifications addressed to them (the messaging service). */
  userId: string;
  email: string;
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

/** A file in an assistant chat, as commerce keeps it (for as long as the chat). */
export interface ChatFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** upload (the person attached it), or made, output, screenshot (the assistant put it there). */
  origin: string;
  attachedAt: string;
  messageId: string | null;
  messageText: string | null;
  /** The store picture it became, if it was added to the store. */
  assetId: string | null;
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
const MAX_ADMIN_SESSIONS = 5_000;

@Injectable()
export class CommerceClient {
  private readonly base = (process.env.COMMERCE_URL ?? 'http://localhost:3101').replace(/\/$/, '');
  private readonly sessions = new Map<string, { session: ShopperSession | null; expires: number }>();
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
    const body = res.ok ? ((await res.json()) as { administrator_id: string; user_id: string; email: string; name: string; store: string }) : null;
    const session = body ? { token, administratorId: body.administrator_id, userId: body.user_id, email: body.email, name: body.name, store: body.store } : null;
    if (this.adminSessions.size >= MAX_ADMIN_SESSIONS) {
      this.adminSessions.clear();
    }
    this.adminSessions.set(key, { session, expires: Date.now() + SESSION_CACHE_MS });
    return session;
  }

  /**
   * The run's assistant session. Asked of commerce on every run, never cached here: commerce hands back the chat's
   * session, kept going by its use, or starts one.
   */
  async assistantSession(request: AssistantSessionRequest): Promise<AssistantSession> {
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
    return { token: body.token, expiresAt: Date.parse(body.expiresAt), store: body.store };
  }

  /**
   * A session for a run the assistant starts by itself (after a background task), continuing the chat as its person
   * while the sign-in it came from lasts. Null when that sign-in has ended: the result then waits for the person.
   */
  async continueAssistantSession(request: { conversation: string; actor: AssistantActor; runtime?: string }): Promise<(AssistantSession & { person: { userId: string; email: string; name: string } }) | null> {
    const res = await fetch(`${this.base}/internal/assistant-sessions/continue`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify(request),
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new BadGatewayException('The commerce service could not continue the assistant session');
    }
    const body = (await res.json()) as { token: string; expiresAt: string; store: string; person: { userId: string; email: string; name: string } };
    return { token: body.token, expiresAt: Date.parse(body.expiresAt), store: body.store, person: body.person };
  }

  /**
   * The person stopped the chat: commerce ends every assistant session of it, so nothing the agent still tries reaches
   * the store. Returns the store the chat belongs to (null when it never had a session).
   */
  async revokeAssistantSessions(conversation: string): Promise<{ store: string | null }> {
    const res = await fetch(`${this.base}/internal/assistant-sessions/revoke`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify({ conversation }),
    });
    if (!res.ok) {
      throw new BadGatewayException(`The commerce service could not end the chat's assistant sessions (${res.status})`);
    }
    return (await res.json()) as { store: string | null };
  }

  /** The assistant started a run by itself in a chat: commerce tells the chat's person, so their open chat attaches to it. */
  async assistantTurn(conversation: string, runId: string): Promise<void> {
    const res = await fetch(`${this.base}/internal/assistant-chats/turns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify({ conversation, runId, automatic: true }),
    });
    if (!res.ok) {
      throw new BadGatewayException(`The commerce service answered ${res.status}`);
    }
  }

  /**
   * A chat's files for the assistant's turn, oldest first; with `message`, commerce first records that the files in it
   * were attached with that message.
   */
  async chatFiles(conversation: string, message?: { id: string; text: string; files: string[] }): Promise<ChatFile[]> {
    const res = await fetch(`${this.base}/internal/assistant-chats/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify({ conversation, message }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new BadGatewayException(`The commerce service answered ${res.status}`);
    }
    return ((await res.json()) as { files: ChatFile[] }).files;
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
