import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { logLine } from '../logging';
import { PreviewTokens } from '../preview/preview-tokens';
import { AuditInputError, auditableUrl, type AuditDevice, BUDGETS, type PageAudit } from './page-audit';
import { PageInspector } from './page-inspector';

const devices = z.array(z.enum(['desktop', 'mobile'])).min(1).max(2).optional().describe('Which screens to check; both unless you say');
const url = z.string().min(1).max(2000).describe("A storefront address (storeProfile.storefrontUrl plus a path), or a studio preview link to review a design's draft");

function text(value: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) };
}

async function answer(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AuditInputError) return text(error.message, true);
    logLine('error', { context: 'review', message: `Review failed: ${String(error)}` });
    return text("The page couldn't be reviewed right now. Try again in a minute.", true);
  }
}

@Injectable()
export class ReviewMcpService {
  constructor(
    private readonly inspector: PageInspector,
    private readonly tokens: PreviewTokens,
  ) {}

  storeOf(input: string): { store: string; draftId: null } {
    const address = auditableUrl(input);
    if (address.origin === new URL(config.previewOrigin).origin) {
      const token = address.pathname.split('/')[3] ?? '';
      try {
        return { store: this.tokens.verify(token).store, draftId: null };
      } catch (error) {
        throw new AuditInputError(error instanceof Error ? error.message : 'This preview link is not valid.');
      }
    }
    const template = new URL((process.env.STOREFRONT_URL_TEMPLATE ?? 'http://{code}.localhost:4200').replace('{code}', 'storecode'));
    const [before, after] = template.host.split('storecode');
    return { store: address.host.slice(before.length, address.host.length - after.length), draftId: null };
  }

  audit(input: string, chosen: AuditDevice[]): Promise<PageAudit> {
    const { store } = this.storeOf(input);
    return this.inspector.audit(input, chosen, store, null);
  }

  async handle(req: Request, res: Response): Promise<void> {
    const server = this.server();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  private server(): McpServer {
    const server = new McpServer(
      { name: 'endofszn-review', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: 'Fixed checks and screenshots of EndofSzn storefront pages and studio previews, as a real browser sees them. Findings from these checks are the strongest evidence a review can have.' },
    );
    server.registerTool(
      'audit_page',
      {
        title: 'Check a storefront page',
        description:
          'Loads a storefront page or a studio preview in a real browser and runs the fixed checks: accessibility (axe, WCAG 2.2 AA, including contrast and alt text), ' +
          `lab performance against the budgets (LCP ${BUDGETS.lcpMs} ms, CLS ${BUDGETS.cls}, Total Blocking Time ${BUDGETS.tbtMs} ms) and the page's internal links. Answers with JSON. Takes up to a minute.`,
        inputSchema: { url, devices },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async ({ url: address, devices: chosen }) => answer(async () => text(JSON.stringify(await this.audit(address, (chosen ?? ['mobile', 'desktop']) as AuditDevice[])))),
    );
    server.registerTool(
      'capture_page',
      {
        title: 'Screenshot a storefront page',
        description:
          'Screenshots of a storefront page or studio preview on a phone (390 wide) and a desktop (1366 wide), from the top, as a shopper first sees it. Screenshots miss what happens on interaction, so say so when a finding rests on one.',
        inputSchema: { url, devices },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async ({ url: address, devices: chosen }) =>
        answer(async () => {
          const { store } = this.storeOf(address);
          const shots = await this.inspector.capture(address, (chosen ?? ['mobile', 'desktop']) as AuditDevice[], store, null);
          return {
            content: [
              { type: 'text', text: `Screenshots of ${address.replace(/\/d\/[^/]+\/[^/]+/, '/d/<design>/<preview>').replace(/([?&])preview=[^&]+/, '$1preview=…')}: ${shots.map(shot => `${shot.device} (top ${shot.height}px)`).join(', ')}` },
              ...shots.map(shot => ({ type: 'image' as const, data: shot.jpeg.toString('base64'), mimeType: 'image/jpeg' })),
            ],
          };
        }),
    );
    return server;
  }
}
