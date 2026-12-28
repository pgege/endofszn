import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CommerceClient } from '../commerce.client';
import { ComputersService } from '../computers.service';
import { config } from '../config';
import { logLine } from '../logging';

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

/** The `sandbox_run` tool over MCP: one stateless server per request, like the other agent targets. */
@Injectable()
export class WorkspaceMcpService {
  constructor(
    private computers: ComputersService,
    private commerce: CommerceClient,
  ) {}

  gatewayAllowed(req: Request): boolean {
    return !config.gatewayKey || sameSecret(req.header('x-gateway-key') ?? '', config.gatewayKey);
  }

  async handle(req: Request, res: Response): Promise<void> {
    const server = this.server(req);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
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
        description:
          'Runs one shell command in your computer for this chat (bash, in ~): eos for the store, git, Python, jq and the usual tools. ' +
          'Output is trimmed to its start and end when long (all of it is in ~/work/.last-output). A command that changes the store ' +
          'asks the person once, for the whole command, before running.',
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
    const owner = await this.commerce.inspect(session);
    if (!owner) return text("The person's sign-in has ended. Tell them to sign in again, then ask you to carry on.", true);
    const toolCall = typeof meta?.toolCallId === 'string' && meta.toolCallId ? meta.toolCallId : `request-${String(requestId)}-${Date.now()}`;
    const run = typeof meta?.[RUN_META] === 'string' ? (meta[RUN_META] as string) : req.header('x-endofszn-run-id') ?? 'unknown';
    const result = await this.computers.run({ chat: `${owner.store}:${owner.conversation}`, run, toolCall, actingFor: session }, command);
    logLine('info', { context: 'workspace', event: 'sandbox.run', message: result.label, kind: result.kind, run, toolCall });
    return this.computers.ready.toToolResult(result) as CallToolResult;
  }
}
