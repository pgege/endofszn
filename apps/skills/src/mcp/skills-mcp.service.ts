import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CommerceClient } from '../commerce.client';
import { logLine } from '../logging';
import { closeMatches, contentOf, RecipeLibrary } from '../recipes/recipe-library';

const ASSISTANT_SESSION_META = 'endofszn/assistantSession';
const TURN_META = 'endofszn/turnId';
const RUN_META = 'endofszn/runId';

function text(value: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) };
}

function idOf(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, 128) : undefined;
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

@Injectable()
export class SkillsMcpService {
  constructor(
    private library: RecipeLibrary,
    private commerce: CommerceClient,
  ) {}

  gatewayAllowed(req: Request): boolean {
    const gatewayKey = process.env.GATEWAY_API_KEY;
    return !gatewayKey || sameSecret(req.header('x-gateway-key') ?? '', gatewayKey);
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
      { name: 'endofszn-skills', version: '1.0.0' },
      {
        capabilities: { tools: {} },
        instructions: "Recipes for getting things done in EndofSzn. Your prompt lists the ones available to you; load one before starting the task it covers.",
      },
    );

    server.registerTool(
      'load_skill',
      {
        title: 'Load a recipe',
        description:
          'Loads one of the recipes listed under available skills: the steps, pitfalls and example operations for a task. ' +
          'A long recipe answers with its section list; call again with query to get the sections you need.',
        inputSchema: {
          name: z.string().min(1).max(100).describe('The recipe name, as listed under available skills'),
          query: z.string().max(200).optional().describe('For a long recipe, what you need from it, such as "refund part of an order"'),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ name, query }, extra) => this.load(req, name, query, extra._meta),
    );

    return server;
  }

  private async load(req: Request, name: string, query: string | undefined, meta?: Record<string, unknown>): Promise<CallToolResult> {
    const fromMeta = meta?.[ASSISTANT_SESSION_META];
    const session = process.env.GATEWAY_API_KEY
      ? req.header('x-assistant-session') || undefined
      : (typeof fromMeta === 'string' && fromMeta) || bearerToken(req);
    if (!session) {
      return text('No assistant session was forwarded. Ask the person to reload the chat.', true);
    }
    const recipe = this.library.find(name);
    if (!recipe) {
      const suggestions = closeMatches(name, this.library.names());
      return text(
        `No recipe named "${name}".${suggestions.length ? ` Did you mean: ${suggestions.join(', ')}?` : ''} ` +
          `The recipes are: ${this.library.names().join(', ')}.`,
        true,
      );
    }
    const turnId = idOf(meta?.[TURN_META]) ?? idOf(req.header('x-endofszn-turn-id'));
    const runId = idOf(meta?.[RUN_META]) ?? idOf(req.header('x-endofszn-run-id'));
    const answer = await this.commerce.recordUse({
      session,
      skill: recipe.name,
      title: recipe.title,
      audiences: recipe.audience,
      turnId,
      runId,
    });
    if (!answer.ok) {
      return text(answer.message, true);
    }
    logLine('info', { context: 'skills', event: 'skill.loaded', message: `Loaded ${recipe.name}`, skill: recipe.name, actor: answer.actor, runId, turnId });
    const skill = { name: recipe.name, title: recipe.title, description: recipe.description };
    return text(JSON.stringify({ skill, content: contentOf(recipe, query) }));
  }
}
