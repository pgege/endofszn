import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { EventType, HttpAgent, type RunAgentInput, type RunErrorEvent, type TextMessageContentEvent } from '@ag-ui/client';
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
  PostgresThreadFeed,
  PostgresThreadInbox,
  PostgresThreadStore,
} from '@pgege/kaboo-runtime';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerResponse } from 'node:http';
import { Pool } from 'pg';
import { finalize, tap } from 'rxjs';
import { attachedWith } from './chat-files';
import { endWithNotice, isStop } from './run-notices';
import { type AssistantActor, CommerceClient } from '../commerce/commerce.client';
import { logLine, requestFields } from '../logging';
import { type AgentTarget, agentFetchFor, agentInvocationsUrl } from './agent-endpoint';
import { AssistantUsageService } from './assistant-usage.service';
import { GatewayTokenService } from './gateway-token.service';
import { ModelBudgetService, type TokenUsage } from './model-budget.service';
import { LONG_RUN_MS, MessagingClient, type RunPerson } from './messaging.client';
import { WorkspaceClient } from './workspace.client';

export const COPILOTKIT_BASE_PATH = '/api/copilotkit';
export const MERCHANT_COPILOTKIT_BASE_PATH = '/api/copilotkit-merchant';
const OWNER_HEADER = 'x-endofszn-verified-owner';
/** Turns the merchant assistant starts by itself after results, per message or answer from the person. */
const AUTOMATIC_TURNS_IN_A_ROW = 3;

interface Caller {
  owner: string;
  token: string;
  store: string;
  /** The signed-in merchant, for notifications about their chat (the shopper assistant has none). */
  person?: RunPerson;
}

interface Audience {
  agentId: string;
  basePath: string;
  actor: AssistantActor;
  sessionCookie: string;
  dailyLimit: number;
  model: string;
  target: AgentTarget;
  signInMessage: string;
  verify(token: string, request: Request): Promise<Caller | null>;
}

type Handler = (req: unknown, res: unknown, next: (error?: unknown) => void) => void;

export function threadOwner(threadId: string): string | null {
  const [scope, id] = threadId.split(':');
  return scope && id ? `${scope}:${id}` : null;
}

function logAgentFailure(agentId: string | undefined, input: RunAgentInput, reason: string): void {
  logLine('error', {
    context: 'agent',
    event: 'agent.run.failed',
    agent: agentId,
    threadId: input.threadId,
    runId: input.runId,
    message: `Agent run failed: ${reason}`,
  });
}

/** How a run ended beyond its outcome: when it started, and what it paused to ask the person, if it did. */
interface RunEnd {
  startedAt: number;
  interrupt: { reason: string; message: string | null } | null;
}

type RunEndHook = (input: RunAgentInput, outcome: 'finished' | 'stopped' | 'failed', text: string, usage: TokenUsage | null, end: RunEnd) => void;

/** RUN_FINISHED.usage lists one entry per agent the run used (kaboo-workflows 0.29+). */
function runUsage(entries: unknown): TokenUsage | null {
  if (!Array.isArray(entries) || !entries.length) return null;
  const sum = (key: string) => entries.reduce((total: number, entry: Record<string, unknown>) => total + (Number(entry?.[key]) || 0), 0);
  const cacheRead = sum('cachedInputTokens');
  const cacheWrite = sum('cacheWriteInputTokens');
  // AG-UI counts cache reads and writes inside inputTokens; TokenUsage (Bedrock's convention) keeps them apart.
  return {
    inputTokens: Math.max(0, sum('inputTokens') - cacheRead - cacheWrite),
    outputTokens: sum('outputTokens'),
    ...(cacheRead ? { cacheReadInputTokens: cacheRead } : {}),
    ...(cacheWrite ? { cacheWriteInputTokens: cacheWrite } : {}),
  };
}

class MonitoredAgent extends HttpAgent {
  onEnd?: RunEndHook;

  override clone() {
    const copy = super.clone() as MonitoredAgent;
    copy.onEnd = this.onEnd;
    return copy;
  }

  override run(input: RunAgentInput) {
    let outcome: 'finished' | 'failed' | null = null;
    const startedAt = Date.now();
    let interrupt: RunEnd['interrupt'] = null;
    const texts = new Map<string, string>();
    let last = '';
    let usage: TokenUsage | null = null;
    return super.run(input).pipe(
      tap({
        next: event => {
          if (event.type === EventType.RUN_ERROR) {
            if (isStop((event as RunErrorEvent).message)) return;
            outcome = 'failed';
            logAgentFailure(this.agentId, input, (event as RunErrorEvent).message);
          } else if (event.type === EventType.RUN_FINISHED) {
            outcome = 'finished';
            usage = runUsage((event as { usage?: unknown }).usage) ?? usage;
            // A run that paused for the person (a question or an approval) finishes with an interrupt outcome.
            const finished = event as { outcome?: { type?: string; interrupts?: Array<{ reason?: string; message?: string }> } };
            const first = finished.outcome?.type === 'interrupt' ? finished.outcome.interrupts?.[0] : undefined;
            if (first) interrupt = { reason: first.reason ?? 'input', message: first.message ?? null };
          } else if (event.type === EventType.TEXT_MESSAGE_CONTENT && !(event as { subagentRunId?: string }).subagentRunId) {
            // Only the entry agent's text is the reply; a sub-agent's is tagged with its run.
            const content = event as TextMessageContentEvent;
            last = content.messageId;
            texts.set(last, (texts.get(last) ?? '') + content.delta);
          }
        },
        error: (error: unknown) => {
          if (isStop(error)) return;
          outcome = 'failed';
          logAgentFailure(this.agentId, input, error instanceof Error ? error.message : String(error));
        },
      }),
      endWithNotice(),
      finalize(() => this.onEnd?.(input, outcome ?? 'stopped', texts.get(last) ?? '', usage, { startedAt, interrupt })),
    );
  }
}

function limit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

@Injectable()
export class ChatRuntimeService implements OnModuleDestroy {
  private readonly logger = new Logger(ChatRuntimeService.name);
  private pool: Pool | null = null;
  private store: PostgresThreadStore | null = null;
  private readonly runners: KabooAgentRunner[] = [];
  private readonly callers = new AsyncLocalStorage<{ caller?: Caller }>();
  private handlers: Array<{ basePath: string; handle: Handler }> | null = null;

  constructor(
    private commerce: CommerceClient,
    private gatewayTokens: GatewayTokenService,
    private usage: AssistantUsageService,
    private budget: ModelBudgetService,
    private workspace: WorkspaceClient,
    private messaging: MessagingClient,
  ) {}

  /** The merchant behind each run in progress, kept from its start (where the session was checked) to its end. */
  private readonly runPeople = new Map<string, { store: string; person: RunPerson }>();
  /** Each run in progress's token, which a request to stop it carries (the agent checks every request's token). */
  private readonly runTokens = new Map<string, string>();

  private audiences(): Audience[] {
    const adminSession = async (token: string, request: Request): Promise<Caller | null> => {
      const storeToken = request.headers.get('vendure-token');
      const session = storeToken ? await this.commerce.adminSession(token, storeToken) : null;
      return session ? { owner: `admin:${session.administratorId}`, token, store: session.store, person: { userId: session.userId, email: session.email, name: session.name } } : null;
    };
    return [
      {
        agentId: 'merchant',
        basePath: MERCHANT_COPILOTKIT_BASE_PATH,
        actor: 'merchant-assistant',
        sessionCookie: process.env.ADMIN_SESSION_COOKIE ?? 'endofszn-admin-session',
        dailyLimit: limit('ASSISTANT_DAILY_LIMIT_MERCHANT', 200),
        model: process.env.BEDROCK_MODEL_ID ?? 'us.anthropic.claude-sonnet-5',
        target: { runtimeArn: process.env.MERCHANT_AGENT_RUNTIME_ARN || null, localUrl: process.env.MERCHANT_AGENT_URL ?? 'http://localhost:8102' },
        signInMessage: 'Sign in to the dashboard to chat with the assistant',
        verify: adminSession,
      },
      {
        agentId: 'shopper',
        basePath: COPILOTKIT_BASE_PATH,
        actor: 'shopper-assistant',
        sessionCookie: process.env.SHOP_SESSION_COOKIE ?? 'endofszn-shop-session',
        dailyLimit: limit('ASSISTANT_DAILY_LIMIT_SHOPPER', 50),
        model: process.env.BEDROCK_MODEL_ID ?? 'us.anthropic.claude-sonnet-5',
        target: { runtimeArn: process.env.AGENT_RUNTIME_ARN || null, localUrl: process.env.AGENT_SERVICE_URL ?? 'http://localhost:8101' },
        signInMessage: 'Sign in to chat with the store assistant',
        verify: async token => {
          const session = await this.commerce.session(token);
          return session ? { owner: `${session.store}:${session.customerId}`, token, store: session.store } : null;
        },
      },
    ];
  }

  private threadStore(): PostgresThreadStore {
    if (!this.store) {
      this.pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
      this.store = new PostgresThreadStore({ pool: this.pool });
    }
    return this.store;
  }

  private runner(audience: Audience): KabooAgentRunner {
    const merchant = audience.agentId === 'merchant';
    const store = this.threadStore();
    const runner = createKabooRunner(store, {
      // Several api tasks share runs: a reconnect that lands on another task follows the run live.
      feed: new PostgresThreadFeed({ dsn: process.env.DATABASE_URL }),
      onStoreError: (error, context) =>
        this.logger.warn(`thread store ${context.op} failed for ${context.threadId}: ${String(error)}`),
      accessPolicy: { ownerOf: threadOwner, allowClearAll: false },
      enrich: async ({ input, automatic }) => {
        await this.refuseChatsWithoutMemory(input.threadId);
        const forwardedProps = await this.forwardedProps(audience, input, automatic === true);
        if (!merchant) return { forwardedProps };
        const [background] = await Promise.all([this.backgroundContext(String(forwardedProps['store']), input.threadId), this.recordAttachments(input)]);
        return { forwardedProps, context: background };
      },
      approvals: { onDecision: (decisions, context) => this.forwardDecisions(decisions, context) },
      // Stop: the agent is asked to stop on the run's own session (AgentCore never tells it the caller left), and
      // before the chat is free the run's sessions end and the computer's work stops, so nothing carries on.
      cancelRun: ({ threadId, runId }) => this.cancelAgentRun(audience, threadId, runId),
      onStop: ({ threadId }) => this.stopChat(audience, threadId),
      // The merchant assistant carries on by itself when a background task in its computer ends: the workspace
      // delivers the result to the chat's inbox, and a run starts once the chat is free (kaboo-runtime's rules).
      ...(merchant
        ? {
            inbox: new PostgresThreadInbox({ pool: this.pool! }),
            automatic: { agent: () => this.agent(audience) as never, maxInARow: AUTOMATIC_TURNS_IN_A_ROW },
            onRunStarted: ({ threadId, runId, automatic }: { threadId: string; runId: string; automatic: boolean }) => {
              if (automatic) void this.commerce.assistantTurn(threadId, runId).catch(error => this.logger.warn(`telling the chat a turn began failed: ${String(error)}`));
            },
          }
        : {}),
    });
    void runner
      .hydrate()
      .then(() => runner.runAllWaiting())
      .catch(error => this.logger.warn(`thread index hydration failed: ${String(error)}`));
    this.runners.push(runner);
    return runner;
  }

  /**
   * What's still running in the background of the chat's computer, as context for every turn: the assistant knows what
   * it's waiting on, whether the person wrote or a result started the turn. Results themselves arrive as the turn's
   * opening message or with the person's message (kaboo-runtime's inbox).
   */
  private async backgroundContext(store: string, conversation: string): Promise<Array<{ description: string; value: string }>> {
    const running = await this.workspace.runningTasks(`${store}:${conversation}`).catch(error => {
      this.logger.warn(`reading the chat's running tasks failed: ${String(error)}`);
      return null;
    });
    if (!running) return [];
    return [
      {
        description: 'Background tasks still running in your computer (each result starts a turn of yours when it ends; never wait for one)',
        value: running.length ? running.map(task => `task ${task.number}: ${task.label} (since ${task.startedAt})`).join('\n') : 'none',
      },
    ];
  }

  /**
   * Records the files the person's new message came with against that message, so the computer's ~/files/index.md
   * says when and with which message each arrived. The turn itself lists only those files (kaboo-workflows' reference
   * manifest); the assistant finds earlier ones in the index.
   */
  private async recordAttachments(input: RunAgentInput): Promise<void> {
    const message = attachedWith(input);
    if (!message) return;
    await this.commerce.chatFiles(input.threadId, message).catch(error => this.logger.warn(`recording the message's files failed: ${String(error)}`));
  }

  private agent(audience: Audience): HttpAgent {
    const agent = new MonitoredAgent({ url: agentInvocationsUrl(audience.target), fetch: agentFetchFor(audience.target) });
    agent.agentId = audience.agentId;
    agent.onEnd = (input, outcome, text, usage, end) => {
      const store = (input.forwardedProps as Record<string, unknown> | undefined)?.['store'];
      if (usage && typeof store === 'string') void this.budget.record(store, audience.agentId, audience.model, usage);
      if (usage) {
        // How much of the prompt the cache served: memory is resent on every model call, so this is what keeps a long
        // chat affordable.
        const read = usage.cacheReadInputTokens ?? 0;
        const written = usage.cacheWriteInputTokens ?? 0;
        const total = read + written + (usage.inputTokens ?? 0);
        this.logger.log(`run ${input.runId} tokens: ${total} in (cache read ${read}, written ${written}, uncached ${usage.inputTokens ?? 0}; ${total ? Math.round((100 * read) / total) : 0}% from the cache), ${usage.outputTokens ?? 0} out`);
      }
      const run = this.runPeople.get(input.runId);
      this.runPeople.delete(input.runId);
      this.runTokens.delete(input.runId);
      if (run && outcome === 'finished') void this.notify(run, input, text, end);
    };
    return agent;
  }

  /** Tells the person the assistant is waiting for them, or finished a long task (they may have left the chat). */
  private async notify(run: { store: string; person: RunPerson }, input: RunAgentInput, text: string, end: RunEnd): Promise<void> {
    // The person's last message names the chat (a run started by results opens with an `event:` message, not theirs).
    const asked = [...input.messages].reverse().find(message => message.role === 'user' && !message.id.startsWith('event:'));
    const askedText = typeof asked?.content === 'string' ? asked.content : '';
    const chat = askedText.trim().replace(/\s+/g, ' ').slice(0, 60) || 'Your chat';
    const link = `/dashboard/?chat=${encodeURIComponent(input.threadId)}`;
    if (end.interrupt) {
      const question = end.interrupt.message?.slice(0, 200) || (end.interrupt.reason === 'approval' ? 'It needs your approval to go on.' : 'It asked you something.');
      await this.messaging.assistantWaiting(run.store, input.runId, { person: run.person, chat, question, link });
    } else if (Date.now() - end.startedAt >= LONG_RUN_MS) {
      const summary = text.trim().replace(/\s+/g, ' ').slice(0, 200) || 'It finished.';
      await this.messaging.assistantFinished(run.store, input.runId, { person: run.person, chat, summary, link });
    }
  }

  private async forwardDecisions(decisions: ApprovalDecision[], context: KabooRunContext): Promise<void> {
    for (const decision of decisions) {
      if (!decision.request) continue;
      if (/^workspace___/.test(decision.tool)) {
        // A whole command in the agent's computer: the workspace service keeps that approval.
        await this.workspace.decide(decision.request, { conversation: context.threadId, decision: decision.decision, scope: decision.scope, reason: decision.reason });
        continue;
      }
      if (!/^shopper___/.test(decision.tool)) continue;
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

  private async forwardedProps(audience: Audience, input: RunAgentInput, automatic = false): Promise<Record<string, unknown>> {
    if (automatic) return this.continuedProps(audience, input);
    const caller = this.callers.getStore()?.caller;
    if (!caller) {
      throw new Error('No verified session for this run');
    }
    const requested = (input.forwardedProps as Record<string, unknown> | undefined) ?? {};
    const design = audience.actor === 'merchant-assistant' && typeof requested['design'] === 'string' && /^[0-9a-f-]{36}$/.test(requested['design']) ? requested['design'] : undefined;
    const assistant = await this.commerce.assistantSession({
      session: caller.token,
      actor: audience.actor,
      conversation: input.threadId,
      store: caller.store,
      runtime: audience.target.runtimeArn ?? agentInvocationsUrl(audience.target),
    });
    const props: Record<string, unknown> = { ...requested };
    delete props['workflow_config'];
    delete props['helper'];
    delete props['design'];
    props['store'] = caller.store;
    if (design) props['design'] = design;
    props['assistantSession'] = assistant.token;
    if (audience.agentId === 'merchant' && caller.person) this.runPeople.set(input.runId, { store: caller.store, person: caller.person });
    props['runToken'] = this.gatewayTokens.enabled ? await this.gatewayTokens.token() : assistant.token;
    this.runTokens.set(input.runId, String(props['runToken']));
    return props;
  }

  /**
   * Chats from before the assistants kept their own memory (January 2027): the assistant answered in them, yet nothing
   * is in its memory. Going on would start it from nothing, so they stay to read and the person starts a new chat. (A
   * chat whose only run failed before the assistant answered has nothing to remember, and goes on.)
   */
  private async refuseChatsWithoutMemory(threadId: string): Promise<void> {
    const store = this.threadStore();
    if ((await store.readMemory(threadId)).length > 0) return;
    const answered = (await store.readEvents(threadId)).some(event => event.type === EventType.TEXT_MESSAGE_START || event.type === EventType.TOOL_CALL_START);
    if (!answered) return;
    throw new Error('This chat is from before the assistant remembered conversations itself, so it can only be read. Start a new chat to continue.');
  }

  /** Asks the agent to stop the thread's run cleanly: a request on the run's own session, carrying its token. */
  private async cancelAgentRun(audience: Audience, threadId: string, runId: string): Promise<void> {
    const runToken = this.runTokens.get(runId);
    if (!runToken) return;
    const url = agentInvocationsUrl(audience.target);
    const res = await agentFetchFor(audience.target)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ threadId, runId: `${runId}:cancel`, messages: [], state: {}, tools: [], context: [], forwardedProps: { kabooCancel: true, runToken } }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`the agent answered the stop with ${res.status}`);
  }

  /**
   * The person stopped the chat: its assistant sessions end (anything the agent still tries is refused) and every
   * task in its computer stops without starting a turn. kaboo-runtime has already closed the run's open calls and
   * discarded results waiting for the chat.
   */
  private async stopChat(audience: Audience, threadId: string): Promise<void> {
    const { store } = await this.commerce.revokeAssistantSessions(threadId);
    if (audience.agentId === 'merchant' && store) await this.workspace.stopChat(`${store}:${threadId}`);
  }

  /**
   * A run the assistant starts by itself (a background result arrived): no browser request is behind it, so the chat's
   * session is continued as its person, while the sign-in the chat came from lasts. When it has ended this throws, and
   * kaboo-runtime holds the results for the person's next message.
   */
  private async continuedProps(audience: Audience, input: RunAgentInput): Promise<Record<string, unknown>> {
    const continued = await this.commerce.continueAssistantSession({
      conversation: input.threadId,
      actor: audience.actor,
      runtime: audience.target.runtimeArn ?? agentInvocationsUrl(audience.target),
    });
    if (!continued) throw new Error("The person's sign-in has ended; the results wait for their next message");
    this.runPeople.set(input.runId, { store: continued.store, person: continued.person });
    const runToken = this.gatewayTokens.enabled ? await this.gatewayTokens.token() : continued.token;
    this.runTokens.set(input.runId, runToken);
    return { store: continued.store, assistantSession: continued.token, runToken };
  }

  expressHandler(): Handler {
    if (!this.handlers) {
      this.handlers = this.audiences().map(audience => {
        const runtime = new CopilotRuntime({
          agents: { [audience.agentId]: this.agent(audience) },
          runner: this.runner(audience) as unknown as AgentRunner,
        });
        const handle = createCopilotExpressHandler({
          runtime,
          basePath: audience.basePath,
          hooks: this.hooks(audience),
        }) as unknown as Handler;
        return { basePath: audience.basePath, handle };
      });
    }
    const handlers = this.handlers;
    return (req, res, next) => {
      const url = (req as { url?: string }).url ?? '';
      const match = handlers.find(({ basePath }) => url === basePath || url.startsWith(`${basePath}/`) || url.startsWith(`${basePath}?`));
      if (!match) {
        next();
        return;
      }
      attachSseHeartbeat(res as ServerResponse);
      this.callers.run({}, () => match.handle(req, res, next));
    };
  }

  private hooks(audience: Audience): CopilotRuntimeHooks {
    return {
      onRequest: async ({ request }) => {
        const token = sessionToken(request, audience.sessionCookie);
        if (!token) throw jsonError(401, audience.signInMessage);
        const caller = await audience.verify(token, request);
        if (!caller) throw jsonError(401, 'Your session has expired. Sign in again');
        const store = this.callers.getStore();
        if (store) store.caller = caller;
        const log = requestFields();
        if (log) Object.assign(log, { person: caller.owner, store: caller.store });
        const headers = new Headers(request.headers);
        headers.set(OWNER_HEADER, caller.owner);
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
        if (route.method === 'agent/run' && owner && (await isNewMessage(request))) {
          const store = this.callers.getStore()?.caller?.store;
          if (store && !(await this.budget.withinBudget(store, audience.agentId))) {
            throw jsonError(429, `This store has used this month's ${audience.agentId} assistant budget. It resets on the 1st (UTC).`);
          }
          const used = await this.usage.countMessage(owner);
          if (used > audience.dailyLimit) {
            throw jsonError(429, `You've reached today's limit of ${audience.dailyLimit} assistant messages. It resets at midnight UTC.`);
          }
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
    for (const runner of this.runners) {
      await runner.drain().catch(() => false);
      await runner.close().catch(() => undefined);
    }
    await this.pool?.end();
  }
}

function sessionToken(request: Request, cookieName: string): string | null {
  const header = request.headers.get('authorization') ?? '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim() || null;
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === cookieName) {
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

async function isNewMessage(request: Request): Promise<boolean> {
  try {
    const body = (await request.clone().json()) as { resume?: unknown[]; messages?: Array<{ role?: string }> };
    return !(Array.isArray(body.resume) && body.resume.length) && body.messages?.at(-1)?.role === 'user';
  } catch {
    return false;
  }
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
