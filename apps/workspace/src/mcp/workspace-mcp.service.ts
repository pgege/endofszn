import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CommerceClient } from '../commerce.client';
import { ComputersService, CONTEXT } from '../computers.service';
import { config } from '../config';
import { logLine } from '../logging';
import { Timings } from '../timings';
import { RunningCommands } from './running-commands';

const ASSISTANT_SESSION_META = 'endofszn/assistantSession';
const RUN_META = 'endofszn/runId';

function text(value: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) };
}

function sameSecret(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearerToken(req: Request): string | undefined {
  const header = req.header('authorization');
  return header?.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() || undefined : undefined;
}

/**
 * How long a tool call waits for its command: under AgentCore Gateway's invocation limit (about 55 seconds) and
 * CloudFront's 60, so a longer command is answered with a job number instead of the gateway's timeout.
 */
const RUNNING_DEADLINE_MS = 45_000;

/** The `sandbox_run` tool over MCP: one stateless server per request, like the other agent targets. */
@Injectable()
export class WorkspaceMcpService {
  private readonly running = new RunningCommands<Awaited<ReturnType<ComputersService['run']>>>(RUNNING_DEADLINE_MS);

  constructor(
    private computers: ComputersService,
    private commerce: CommerceClient,
    private timings: Timings,
  ) {}

  gatewayAllowed(req: Request): boolean {
    return !config.gatewayKey || sameSecret(req.header('x-gateway-key') ?? '', config.gatewayKey);
  }

  async handle(req: Request, res: Response): Promise<void> {
    const server = this.server(req);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    // A request the transport refuses (a 400 or 406) says why only here: log it with what the client sent.
    transport.onerror = error =>
      logLine('warn', {
        context: 'workspace-mcp',
        message: `Refused an MCP request: ${error.message}`,
        method: typeof req.body === 'object' && req.body && 'method' in req.body ? String((req.body as { method: unknown }).method) : Array.isArray(req.body) ? 'batch' : typeof req.body,
        protocolVersion: req.header('mcp-protocol-version') ?? null,
        accept: req.header('accept') ?? null,
        session: req.header('mcp-session-id') ? 'present' : 'absent',
      });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  private server(req: Request): McpServer {
    const server = new McpServer(
      { name: 'endofszn-workspace', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: 'Your computer for this chat: run shell commands, eos (the store), scripts, and view pictures.' },
    );
    server.registerTool(
      'sandbox_run',
      {
        title: 'Run in your computer',
        // The computer's guide travels with the tool (cached with the tool list), so no step goes on reading it.
        description: `Runs one shell command in your computer for this chat (bash, in ~): eos for the store, git, Python, jq and the usual tools.\n\n${CONTEXT.replace(/^# Your computer\n\n/, '')}`,
        inputSchema: { command: z.string().min(1).max(200_000).describe('The shell command, as you would type it') },
        annotations: { openWorldHint: false },
      },
      async ({ command }, extra) => this.run(req, command, extra._meta, extra.requestId),
    );
    return server;
  }

  private async run(req: Request, command: string, meta: Record<string, unknown> | undefined, requestId: unknown): Promise<CallToolResult> {
    const fromMeta = meta?.[ASSISTANT_SESSION_META];
    const session = config.gatewayKey ? req.header('x-assistant-session') || undefined : (typeof fromMeta === 'string' && fromMeta) || bearerToken(req);
    if (!session) return text('No assistant session was forwarded. Ask the person to reload the chat.', true);
    const started = performance.now();
    const owner = await this.commerce.inspect(session);
    const inspect = Math.round(performance.now() - started);
    if (!owner) return text("The person's sign-in has ended. Tell them to sign in again, then ask you to carry on.", true);
    const toolCall = typeof meta?.toolCallId === 'string' && meta.toolCallId ? meta.toolCallId : `request-${String(requestId)}-${Date.now()}`;
    const run = typeof meta?.[RUN_META] === 'string' ? (meta[RUN_META] as string) : req.header('x-endofszn-run-id') ?? 'unknown';
    const chat = `${owner.store}:${owner.conversation}`;
    // `job <n>` collects a command that outlasted its tool call; anything else runs in the computer.
    const collecting = /^\s*job\s+(\d+)\s*$/.exec(command);
    const outcome = collecting ? await this.running.collect(chat, Number(collecting[1])) : await this.running.run(chat, this.computers.run({ chat, run, toolCall, actingFor: session }, command));
    if ('unknown' in outcome) return text(`There's no job ${collecting?.[1]} in this chat (a job's result can be collected once). Run the command again if you still need it.`, true);
    if (!outcome.done) {
      const job = 'job' in outcome ? outcome.job : Number(collecting?.[1]);
      logLine('info', { context: 'workspace', event: 'sandbox.run', message: 'Still running', kind: 'running', run, toolCall });
      return text(
        `Still running after ${RUNNING_DEADLINE_MS / 1000} seconds: job ${job}. It carries on in the computer; don't run it again. Run \`job ${job}\` to get its result (it waits up to ${RUNNING_DEADLINE_MS / 1000} seconds, and says again if it's still going).`,
      );
    }
    const result = outcome.value;
    logLine('info', { context: 'workspace', event: 'sandbox.run', message: result.label, kind: result.kind, run, toolCall });
    const reply = this.computers.ready.toToolResult(result) as CallToolResult;
    this.timings.record('sandbox_run', performance.now() - started, {
      chat,
      ref: toolCall,
      detail: { inspect, ...result.timings, kind: result.kind, label: result.label, command: command.slice(0, 300), pictures: result.kind === 'done' ? result.pictures.length : 0 },
    });
    return reply;
  }
}
