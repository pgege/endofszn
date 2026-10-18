import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { HttpException, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CommerceAccess, type TerminalCaller } from '../access/commerce-access';
import { DesignService } from '../designs/design.service';
import { BusyError } from '../drafts/writers.service';
import { isInternal } from '../internal/internal-key.guard';
import { logLine } from '../logging';
import { UsageError } from './studio-commands';
import { TerminalService } from './terminal.service';

const ASSISTANT_SESSION_META = 'endofszn/assistantSession';
const RUN_META = 'endofszn/runId';

const DESCRIPTION = [
  "Runs one bash command in this design's workspace: the storefront's own code (React Router 7 with Tailwind, in app/) with Node, npm, TypeScript, ESLint, Prettier, Vite, React Router's CLI, ripgrep, ast-grep and git.",
  "Edit with sed -i or perl -pi for small changes, cat > file <<'EOF' for new or rewritten files, git apply for multi-line patches and ast-grep for structural rewrites. Don't start dev servers or builds to see your work: the preview updates by itself after every change.",
  'After a command that changes files the result lists them, the new draft, whether the preview rendered it (with any runtime errors), type errors anywhere in the project and lint errors in the changed files. Fix those before moving on.',
  'Commands run for up to 15 minutes; use `studio bg <command>` for longer ones. Commands that start with `studio` go to the studio instead (`studio help` lists them): status, diff, save, versions, restore, template-merge, and the commands that look at and use the preview like a shopper.',
  'Protected files (the root, configs and STOREFRONT.md) are put back if changed. Photos belong in the media library, not the code.',
].join(' ');

const PREVIEW_TOKEN = /\/(d|_studio\/(?:preview|check))\/([^/\s"']+\/)?[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g;

export function withoutTokens(value: string): string {
  return value.replace(PREVIEW_TOKEN, (_match, kind: string, design?: string) => (kind === 'd' ? `/d/${design ?? ''}<preview>` : `/${kind}/<preview>`));
}

function text(value: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: withoutTokens(value) }], ...(isError ? { isError: true } : {}) };
}

const header = (req: Request, name: string) => req.header(name) || null;

@Injectable()
export class TerminalMcpService {
  constructor(
    private readonly terminal: TerminalService,
    private readonly access: CommerceAccess,
    private readonly designs: DesignService,
  ) {}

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

  async caller(req: Request, meta: Record<string, unknown> | undefined): Promise<TerminalCaller> {
    const runFromMeta = typeof meta?.[RUN_META] === 'string' ? (meta[RUN_META] as string) : null;
    if (isInternal(req)) {
      const store = header(req, 'x-studio-store');
      const designId = header(req, 'x-studio-design');
      if (!store || !designId) throw new UsageError('x-studio-store and x-studio-design name the design');
      const actor = { kind: 'builder' as const, name: 'Builder', personId: header(req, 'x-studio-person'), actingFor: header(req, 'x-studio-person-name'), chatId: header(req, 'x-studio-chat'), runId: runFromMeta ?? header(req, 'x-studio-run') };
      await this.designs.get(designId, store);
      return { store, designId, actor };
    }
    const fromMeta = meta?.[ASSISTANT_SESSION_META];
    const bearer = (req.header('authorization') ?? '').replace(/^Bearer\s+/i, '') || undefined;
    const token = process.env.GATEWAY_API_KEY ? req.header('x-assistant-session') || undefined : (typeof fromMeta === 'string' && fromMeta) || bearer;
    if (!token) throw new UsageError('No assistant session was forwarded. Ask the person to reload the chat.');
    const caller = await this.access.caller(token);
    await this.designs.get(caller.designId, caller.store);
    return runFromMeta ? { ...caller, actor: { ...caller.actor, runId: runFromMeta } } : caller;
  }

  private server(req: Request): McpServer {
    const server = new McpServer(
      { name: 'endofszn-studio', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: "The storefront studio: one terminal in the design's workspace, on behalf of the person in the chat." },
    );
    server.registerTool(
      'terminal',
      {
        title: 'Terminal',
        description: DESCRIPTION,
        inputSchema: { command: z.string().min(1).max(20_000).describe('One bash command, or a studio subcommand such as `studio help`') },
        annotations: { destructiveHint: true, openWorldHint: false },
      },
      async ({ command }, extra) => {
        let caller: TerminalCaller | null = null;
        try {
          caller = await this.caller(req, extra._meta as Record<string, unknown> | undefined);
          const answer = await this.terminal.run(caller, command);
          return {
            content: [{ type: 'text', text: withoutTokens(answer.text) }, ...answer.images.map(image => ({ type: 'image' as const, data: image.toString('base64'), mimeType: 'image/jpeg' }))],
            _meta: { 'endofszn/label': answer.summary, 'endofszn/changed': answer.result?.changed ?? [], 'endofszn/draft': answer.result?.draft ?? null },
          };
        } catch (error) {
          if (error instanceof UsageError || error instanceof BusyError || error instanceof HttpException) return text(error.message, true);
          logLine('error', { context: 'terminal', message: `Terminal command failed: ${String(error)}`, design: caller?.designId });
          return text(`The command couldn't run: ${error instanceof Error ? error.message : String(error)}`, true);
        }
      },
    );
    return server;
  }
}
