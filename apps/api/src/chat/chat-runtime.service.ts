import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { HttpAgent, type RunAgentInput } from '@ag-ui/client';
import {
  CopilotRuntime,
  type AgentRunner,
  type CopilotRuntimeHooks,
  type LocalThreadEndpointRecord,
  type RouteInfo,
} from '@copilotkit/runtime/v2';
import { createCopilotExpressHandler } from '@copilotkit/runtime/v2/express';
import {
  type ApprovalDecision,
  createKabooRunner,
  type KabooAgentRunner,
  type KabooRunContext,
  PostgresThreadStore,
} from '@pgege/kaboo-runtime';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerResponse } from 'node:http';
import { Pool } from 'pg';
import { CommerceClient, type ShopperSession } from '../commerce/commerce.client';
import { agentFetch, agentInvocationsUrl, agentRuntimeArn } from './agent-endpoint';
import { GatewayTokenService } from './gateway-token.service';

export const COPILOTKIT_BASE_PATH = '/api/copilotkit';
export const AGENT_ID = 'shopper';
const SESSION_COOKIE = process.env.SHOP_SESSION_COOKIE ?? 'endofszn-shop-session';
const OWNER_HEADER = 'x-endofszn-verified-owner';

const callerSession = new AsyncLocalStorage<{ session?: ShopperSession }>();

export function threadOwner(threadId: string): string | null {
  const [store, customer] = threadId.split(':');
  return store && customer ? `${store}:${customer}` : null;
}

@Injectable()
export class ChatRuntimeService implements OnModuleDestroy {
  private readonly logger = new Logger(ChatRuntimeService.name);
  private pool: Pool | null = null;
  private store: PostgresThreadStore | null = null;
  private runner: KabooAgentRunner | null = null;
  private handler: ((req: unknown, res: unknown, next: (error?: unknown) => void) => void) | null = null;

  constructor(
    private commerce: CommerceClient,
    private gatewayTokens: GatewayTokenService,
  ) {}

  private threadStore(): PostgresThreadStore {
    if (!this.store) {
      this.pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
      this.store = new PostgresThreadStore({ pool: this.pool });
    }
    return this.store;
  }

  private getRunner(): KabooAgentRunner {
    if (!this.runner) {
      this.runner = createKabooRunner(this.threadStore(), {
        onStoreError: (error, context) =>
          this.logger.warn(`thread store ${context.op} failed for ${context.threadId}: ${String(error)}`),
        accessPolicy: { ownerOf: threadOwner, allowClearAll: false },
        enrich: ({ input }) => this.forwardedProps(input),
        approvals: { onDecision: (decisions, context) => this.forwardDecisions(decisions, context) },
      });
      void this.runner.hydrate().catch(error => this.logger.warn(`thread index hydration failed: ${String(error)}`));
    }
    return this.runner;
  }

  private buildAgent(): HttpAgent {
    const agent = new HttpAgent({ url: agentInvocationsUrl(), fetch: agentFetch });
    agent.agentId = AGENT_ID;
    return agent;
  }

  private async forwardDecisions(decisions: ApprovalDecision[], context: KabooRunContext): Promise<void> {
    for (const decision of decisions) {
      if (!decision.request || !/^(merchant|shopper)___/.test(decision.tool)) continue;
      if (!context.ownerId) throw new Error('The conversation has no owner to decide for');
      await this.commerce.decideApproval(decision.request, {
        owner: context.ownerId,
        conversation: context.threadId,
        decision: decision.decision,
        scope: decision.scope,
        reason: decision.reason,
        input: decision.input,
      });
    }
  }

  private async forwardedProps(input: RunAgentInput): Promise<Record<string, unknown>> {
    const session = callerSession.getStore()?.session;
    if (!session) {
      throw new Error('No verified shopper session for this run');
    }
    const assistant = await this.commerce.assistantSession({
      session: session.token,
      actor: 'shopper-assistant',
      conversation: input.threadId,
      store: session.store,
      runtime: agentRuntimeArn() ?? agentInvocationsUrl(),
    });
    const props: Record<string, unknown> = { ...((input.forwardedProps as Record<string, unknown> | undefined) ?? {}) };
    delete props['workflow_config'];
    props['store'] = session.store;
    props['assistantSession'] = assistant.token;
    props['runToken'] = this.gatewayTokens.enabled ? await this.gatewayTokens.token() : assistant.token;
    return props;
  }

  expressHandler(): (req: unknown, res: unknown, next: (error?: unknown) => void) => void {
    if (!this.handler) {
      const runtime = new CopilotRuntime({
        agents: { [AGENT_ID]: this.buildAgent() },
        runner: this.getRunner() as unknown as AgentRunner,
      });
      const inner = createCopilotExpressHandler({
        runtime,
        basePath: COPILOTKIT_BASE_PATH,
        hooks: this.hooks(),
      }) as unknown as (req: unknown, res: unknown, next: (error?: unknown) => void) => void;
      this.handler = (req, res, next) => {
        const url = (req as { url?: string }).url;
        if (typeof url === 'string' && url.startsWith(COPILOTKIT_BASE_PATH)) {
          attachSseHeartbeat(res as ServerResponse);
        }
        callerSession.run({}, () => inner(req, res, next));
      };
    }
    return this.handler;
  }

  private hooks(): CopilotRuntimeHooks {
    return {
      onRequest: async ({ request }) => {
        const token = sessionToken(request);
        if (!token) throw jsonError(401, 'Sign in to chat with the store assistant');
        const session = await this.commerce.session(token);
        if (!session) throw jsonError(401, 'Your session has expired. Sign in again');
        const store = callerSession.getStore();
        if (store) store.session = session;
        const headers = new Headers(request.headers);
        headers.set(OWNER_HEADER, `${session.store}:${session.customerId}`);
        return new Request(request, { headers });
      },
      onBeforeHandler: async ({ request, route }) => {
        if (route.method === 'threads/clear') {
          throw jsonError(403, 'Clearing all threads is not allowed');
        }
        const owner = request.headers.get(OWNER_HEADER);
        const threadId = await routeThreadId(route, request);
        if (threadId !== null && (owner === null || threadOwner(threadId) !== owner)) {
          throw jsonError(403, 'This conversation belongs to someone else');
        }
      },
      onResponse: async ({ request, response, route }) => {
        if (route.method !== 'threads/list' || !response.ok) return;
        const owner = request.headers.get(OWNER_HEADER);
        const body = (await response.clone().json()) as { threads?: LocalThreadEndpointRecord[]; nextCursor?: string | null };
        const threads = (body.threads ?? []).filter(thread => owner !== null && thread.createdById === owner);
        return Response.json({ ...body, threads });
      },
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}

function sessionToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim() || null;
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === SESSION_COOKIE) {
      try {
        const value = decodeURIComponent(part.slice(eq + 1).trim());
        const parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as { token?: string };
        return parsed.token ?? null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), { status, headers: { 'content-type': 'application/json' } });
}

async function routeThreadId(route: RouteInfo, request: Request): Promise<string | null> {
  if ('threadId' in route && typeof route.threadId === 'string') return route.threadId;
  if (route.method === 'agent/run' || route.method === 'agent/connect' || route.method === 'agent/suggest') {
    try {
      const body = (await request.clone().json()) as { threadId?: unknown };
      return typeof body.threadId === 'string' ? body.threadId : null;
    } catch {
      return null;
    }
  }
  return null;
}

const SSE_HEARTBEAT_MS = 15_000;

function attachSseHeartbeat(res: ServerResponse): void {
  let last = Date.now();
  const write = res.write.bind(res);
  res.write = ((chunk: Parameters<ServerResponse['write']>[0], ...rest: unknown[]) => {
    last = Date.now();
    return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof res.write;
  const timer = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(timer);
      return;
    }
    if (!res.headersSent) return;
    if (!String(res.getHeader('content-type') ?? '').startsWith('text/event-stream')) {
      clearInterval(timer);
      return;
    }
    if (Date.now() - last >= SSE_HEARTBEAT_MS) {
      last = Date.now();
      write(':hb\n\n');
    }
  }, 5_000);
  res.once('close', () => clearInterval(timer));
}
