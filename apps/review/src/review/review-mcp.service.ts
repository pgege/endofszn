import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { logLine } from '../logging';
import { BUDGETS, Device, PageReviewService, ReviewInputError } from './page-review.service';

const devices = z
  .array(z.enum(['desktop', 'mobile']))
  .min(1)
  .max(2)
  .optional()
  .describe('Which screens to check; both unless you say');

const url = z
  .string()
  .min(1)
  .max(2000)
  .describe('A storefront address: storeProfile.storefrontUrl plus a path, or a design preview link from createDesignPreviewLink to review a draft');

function text(value: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) };
}

export function sameSecret(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function answer(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ReviewInputError) return text(error.message, true);
    logLine('error', { context: 'review', message: `Review failed: ${String(error)}` });
    return text("The page couldn't be reviewed right now. Try again in a minute.", true);
  }
}

@Injectable()
export class ReviewMcpService {
  constructor(private reviews: PageReviewService) {}

  gatewayAllowed(req: Request): boolean {
    const gatewayKey = process.env.GATEWAY_API_KEY;
    return !gatewayKey || sameSecret(req.header('x-gateway-key') ?? '', gatewayKey);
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
      {
        capabilities: { tools: {} },
        instructions:
          'Fixed checks and screenshots of EndofSzn storefront pages, as a real browser sees them. ' +
          'Findings from these checks are the strongest evidence a review can have.',
      },
    );

    server.registerTool(
      'audit_page',
      {
        title: 'Check a storefront page',
        description:
          'Loads a storefront page in a real browser and runs the fixed checks: accessibility (axe, WCAG 2.2 AA, including contrast and alt text), ' +
          `lab performance against the budgets (LCP ${BUDGETS.lcpMs} ms, CLS ${BUDGETS.cls}, Total Blocking Time ${BUDGETS.tbtMs} ms) and the page's internal links. ` +
          'Answers with JSON. Takes up to a minute.',
        inputSchema: { url, devices },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async ({ url: address, devices: chosen }) =>
        answer(async () => text(JSON.stringify(await this.reviews.audit(address, (chosen ?? ['mobile', 'desktop']) as Device[])))),
    );

    server.registerTool(
      'capture_page',
      {
        title: 'Screenshot a storefront page',
        description:
          'Screenshots of a storefront page on a phone (390 wide) and a desktop (1366 wide), from the top, as a shopper first sees it. ' +
          'Screenshots miss what happens on interaction, so say so when a finding rests on one.',
        inputSchema: { url, devices },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async ({ url: address, devices: chosen }) =>
        answer(async () => {
          const shots = await this.reviews.capture(address, (chosen ?? ['mobile', 'desktop']) as Device[]);
          return {
            content: [
              {
                type: 'text',
                text: `Screenshots of ${address.replace(/([?&])preview=[^&]+/, '$1preview=…')}: ${shots.map(shot => `${shot.device} (top ${shot.height}px)`).join(', ')}`,
              },
              ...shots.map(shot => ({ type: 'image' as const, data: shot.jpeg.toString('base64'), mimeType: 'image/jpeg' })),
            ],
          };
        }),
    );

    return server;
  }
}
