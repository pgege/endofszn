import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, SessionService, TransactionalConnection } from '@vendure/core';
import { Request, Response } from 'express';
import { Kind, parse } from 'graphql';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { bearerToken } from '../../tenancy/shopper-session';
import { AssistantSession } from '../entities/assistant-session.entity';
import { AssistantSessionService } from '../services/assistant-session.service';
import { AssistantFileService } from '../services/assistant-file.service';
import { AssistantApi, AssistantSchemaService, ownApiUrl } from './assistant-schema.service';
import { MERCHANT_GUIDE, SHOPPER_GUIDE } from './guides';
import { capResponse, RUN_TIMEOUT_MS, withImages } from './limits';
import { formatWebResult, PRESET_TOOLS } from './preset-tools';

export type Audience = 'merchant' | 'shopper';

const ASSISTANT_SESSION_META = 'endofszn/assistantSession';
const RUN_META = 'endofszn/runId';
const TURN_META = 'endofszn/turnId';

interface Caller {
    token: string;
    assistant: AssistantSession;
}

interface Trace {
    runId?: string;
    turnId?: string;
    toolCallId?: string;
}

interface Run {
    document: string;
    variables?: Record<string, unknown>;
    store?: string;
    description?: string;
}

const AUDIENCES: Record<Audience, { api: AssistantApi; guide: string; who: string }> = {
    merchant: { api: 'admin', guide: MERCHANT_GUIDE, who: 'the store team member chatting' },
    shopper: { api: 'shop', guide: SHOPPER_GUIDE, who: 'the shopper chatting' },
};

export function isAudience(value: string): value is Audience {
    return value in AUDIENCES;
}

export function guideFor(audience: Audience): string {
    return AUDIENCES[audience].guide;
}

function text(value: string, isError = false): CallToolResult {
    return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) };
}

function metaId(meta: Record<string, unknown> | undefined, key: string): string | undefined {
    const id = meta?.[key];
    return typeof id === 'string' && id ? id.slice(0, 100) : undefined;
}

function traceOf(req: Request, meta?: Record<string, unknown>): Trace {
    return {
        runId: metaId(meta, RUN_META) ?? req.header('x-endofszn-run-id')?.slice(0, 100),
        turnId: metaId(meta, TURN_META),
        toolCallId: metaId(meta, 'toolCallId'),
    };
}

function sameSecret(presented: string, expected: string): boolean {
    const a = Buffer.from(presented);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

export function rootFieldsOf(document: string): string[] {
    const operation = parse(document).definitions.find(definition => definition.kind === Kind.OPERATION_DEFINITION);
    if (!operation || operation.kind !== Kind.OPERATION_DEFINITION) return [];
    return operation.selectionSet.selections.flatMap(selection => (selection.kind === Kind.FIELD ? [selection.name.value] : ['(fragment)']));
}

export function approvalRequestOf(body: { errors?: Array<{ extensions?: Record<string, unknown> }> }): Record<string, unknown> | undefined {
    const approval = body.errors?.find(error => error.extensions?.code === 'APPROVAL_REQUIRED')?.extensions?.approval;
    return approval && typeof approval === 'object' ? (approval as Record<string, unknown>) : undefined;
}

@Injectable()
export class AssistantMcpService {
    constructor(
        private connection: TransactionalConnection,
        private sessionService: SessionService,
        private assistants: AssistantSessionService,
        private schemas: AssistantSchemaService,
        private files: AssistantFileService,
    ) {}

    gatewayAllowed(req: Request): boolean {
        const gatewayKey = process.env.GATEWAY_API_KEY;
        return !gatewayKey || sameSecret(req.header('x-gateway-key') ?? '', gatewayKey);
    }

    async handle(audience: Audience, req: Request, res: Response): Promise<void> {
        const server = this.server(audience, req);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on('close', () => {
            void transport.close();
            void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
    }

    private server(audience: Audience, req: Request): McpServer {
        const { api, guide, who } = AUDIENCES[audience];
        const server = new McpServer(
            { name: `endofszn-${audience}`, version: '1.0.0' },
            {
                capabilities: { tools: {}, resources: {} },
                instructions: `GraphQL tools for EndofSzn's ${api === 'admin' ? 'Admin' : 'Shop'} API, acting for ${who}. Read endofszn://guides/${audience} first.`,
            },
        );
        const caller = (meta?: Record<string, unknown>) => this.caller(req, api, meta);

        server.registerResource(
            `${audience}-guide`,
            `endofszn://guides/${audience}`,
            { title: `How to help ${audience === 'merchant' ? 'merchants' : 'shoppers'}`, mimeType: 'text/markdown' },
            async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: guide }] }),
        );

        server.registerTool(
            'search_schema',
            {
                title: 'Search the GraphQL schema',
                description:
                    'Finds the queries, mutations and types whose names or descriptions match the given words, as compact SDL with ' +
                    'one-line descriptions. Use it when the guide does not cover a task, then build the operation from what it returns.',
                inputSchema: { terms: z.string().min(1).max(200).describe('A few words, such as "product price" or "order refund"') },
                annotations: { readOnlyHint: true, openWorldHint: false },
            },
            async ({ terms }) => text(await this.schemas.search(api, terms)),
        );

        server.registerTool(
            'describe_types',
            {
                title: 'Describe GraphQL types',
                description: 'Returns the full SDL, with descriptions, of the named types: their fields and arguments, or their values.',
                inputSchema: { names: z.array(z.string().min(1).max(100)).min(1).max(10).describe('Type names, such as ["ProductVariant"]') },
                annotations: { readOnlyHint: true, openWorldHint: false },
            },
            async ({ names }) => text(await this.schemas.describe(api, names)),
        );

        server.registerTool(
            'validate',
            {
                title: 'Check a GraphQL operation',
                description:
                    'Checks a query or mutation against the live schema and the assistant limits without running it: syntax, fields, ' +
                    'argument and variable types, depth of 10 at most, take of 100 at most.',
                inputSchema: {
                    document: z.string().min(1).max(20_000).describe('One GraphQL query or mutation'),
                    variables: z.record(z.string(), z.unknown()).optional().describe('The operation variables'),
                },
                annotations: { readOnlyHint: true, openWorldHint: false },
            },
            async ({ document, variables }) => {
                const checked = await this.schemas.check(api, document, variables);
                return checked.ok
                    ? text(`Valid ${checked.operation}: ${checked.fields.join(', ')}`)
                    : text(`Not valid:\n- ${checked.errors.join('\n- ')}`, true);
            },
        );

        const runInput = {
            document: z.string().min(1).max(20_000).describe('One GraphQL operation'),
            variables: z.record(z.string(), z.unknown()).optional().describe('The operation variables'),
            ...(api === 'admin'
                ? { store: z.string().max(100).optional().describe("A store code from me { channels { code } }; the selected store if left out") }
                : {}),
        };

        server.registerTool(
            'run_query',
            {
                title: 'Run a GraphQL query',
                description: `Runs a read-only query on the ${api === 'admin' ? 'Admin' : 'Shop'} API as ${who} and returns the JSON response. Refuses mutations.`,
                inputSchema: runInput,
                annotations: { readOnlyHint: true, openWorldHint: false },
            },
            async (run: Run, extra) => this.run(await caller(extra._meta), api, run, 'query', traceOf(req, extra._meta)),
        );

        server.registerTool(
            'run_mutation',
            {
                title: 'Run a GraphQL mutation',
                description:
                    `Runs a mutation on the ${api === 'admin' ? 'Admin' : 'Shop'} API as ${who}. A change that needs the person's approval ` +
                    'does not run yet: EndofSzn asks them, and runs it once they approve.',
                inputSchema: {
                    ...runInput,
                    description: z
                        .string()
                        .max(300)
                        .optional()
                        .describe('One plain sentence for the person saying what the change does, shown when they are asked to approve it'),
                },
                annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
            },
            async (run: Run, extra) => this.run(await caller(extra._meta), api, run, 'mutation', traceOf(req, extra._meta)),
        );

        if (audience === 'merchant') {
            for (const tool of PRESET_TOOLS) {
                server.registerTool(
                    tool.name,
                    {
                        title: tool.title,
                        description: tool.description,
                        inputSchema: tool.inputSchema,
                        annotations: { readOnlyHint: tool.readOnly, openWorldHint: true },
                    },
                    async (args: Record<string, unknown>, extra) =>
                        formatWebResult(
                            tool,
                            await this.run(await caller(extra._meta), api, { document: tool.document, variables: tool.variables(args) }, tool.kind, traceOf(req, extra._meta)),
                        ),
                );
            }
        }

        return server;
    }

    private async caller(req: Request, api: AssistantApi, meta?: Record<string, unknown>): Promise<Caller | string> {
        const fromMeta = meta?.[ASSISTANT_SESSION_META];
        const token = process.env.GATEWAY_API_KEY
            ? req.header('x-assistant-session') || undefined
            : (typeof fromMeta === 'string' && fromMeta) || bearerToken(req);
        if (!token) {
            return 'No assistant session was forwarded. Ask the person to reload the chat.';
        }
        const session = await this.sessionService.getSessionFromToken(token);
        const assistant = await this.assistants.assistantOf(session);
        if (!assistant || assistant === 'expired') {
            return "The person's sign-in has ended (they signed out, or it timed out). Tell them to sign in again, then ask you to carry on; nothing done so far is lost.";
        }
        if (session?.apiType !== api) {
            return 'This assistant session belongs to the other API.';
        }
        return { token, assistant };
    }

    private async run(
        caller: Caller | string,
        api: AssistantApi,
        run: Run,
        kind: 'query' | 'mutation',
        { runId, turnId, toolCallId }: Trace,
    ): Promise<CallToolResult> {
        if (typeof caller === 'string') {
            return text(caller, true);
        }
        const checked = await this.schemas.check(api, run.document, run.variables);
        if (!checked.ok) {
            return text(`Not run:\n- ${checked.errors.join('\n- ')}`, true);
        }
        if (checked.operation !== kind) {
            return text(kind === 'query' ? 'run_query only reads. Use run_mutation for changes.' : 'run_mutation only changes. Use run_query to read.', true);
        }
        const store = await this.storeFor(caller, api, run.store);
        if (!store) {
            return text(`Unknown store ${run.store}. List the stores with me { channels { code } }.`, true);
        }
        let res: globalThis.Response;
        try {
            res = await fetch(ownApiUrl(api), {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${caller.token}`,
                    'vendure-token': store.token,
                    ...(runId ? { 'x-endofszn-run-id': runId } : {}),
                    ...(turnId ? { 'x-endofszn-turn-id': turnId } : {}),
                    ...(toolCallId ? { 'x-endofszn-tool-call-id': toolCallId } : {}),
                },
                body: JSON.stringify({ query: run.document, variables: run.variables ?? {} }),
                signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
            });
        } catch (error) {
            return text((error as Error).name === 'TimeoutError' ? `The operation took longer than ${RUN_TIMEOUT_MS / 1000} seconds and was stopped.` : 'The operation could not run.', true);
        }
        const body = (await res.json()) as { data?: unknown; errors?: Array<{ message: string; extensions?: Record<string, unknown> }> };
        if (kind === 'mutation') {
            const approval = approvalRequestOf(body);
            if (approval) {
                return { content: [{ type: 'text', text: JSON.stringify({ kaboo_approval: approval }) }], structuredContent: { kaboo_approval: approval } };
            }
        }
        const found = withImages(body);
        const kept = await Promise.all(
            found.images.map((image, index) =>
                image.named
                    ? null
                    : this.files
                          .keepImage(caller.assistant, image, `screenshot-${index + 1}.${image.mimeType === 'image/png' ? 'png' : image.mimeType === 'image/webp' ? 'webp' : 'jpg'}`)
                          .catch(() => null),
            ),
        );
        const shown = kept.some(Boolean) ? withImages(body, kept) : found;
        return {
            content: [{ type: 'text', text: capResponse(JSON.stringify(shown.body)) }, ...shown.images.map(image => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType }))],
            ...(!body.data && !!body.errors?.length ? { isError: true } : {}),
        };
    }

    private async storeFor(caller: Caller, api: AssistantApi, requested?: string): Promise<Channel | null> {
        const channels = this.connection.rawConnection.getRepository(Channel);
        if (!requested || api === 'shop') {
            return channels.findOne({ where: { id: caller.assistant.channelId } });
        }
        const store = await channels.findOne({ where: { code: requested.trim() } });
        return store && store.code !== DEFAULT_CHANNEL_CODE ? store : null;
    }
}
