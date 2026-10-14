import {
    applyDecorators,
    ArgumentsHost,
    Body,
    Catch,
    ExceptionFilter,
    HttpCode,
    PipeTransform,
    Post,
    UseFilters,
} from '@nestjs/common';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

export interface ToolDefinition<Input extends z.ZodType = z.ZodType> {
    /** snake_case and stable: the gateway exposes it as `<service>___<name>`. */
    name: string;
    /** Written as a prompt: when to call the tool, how paging works, how it fails. */
    description: string;
    input: Input;
}

export type ToolInputOf<T extends ToolDefinition> = z.infer<T['input']>;

const registry = new Map<string, ToolDefinition>();

export function defineTool<Input extends z.ZodType>(definition: ToolDefinition<Input>): ToolDefinition<Input> {
    if (!/^[a-z][a-z0-9_]*$/.test(definition.name)) {
        throw new Error(`Tool name "${definition.name}" must be snake_case`);
    }
    return definition;
}

export class ToolInputError extends Error {
    constructor(
        readonly tool: string,
        readonly issues: Array<{ path: string; message: string }>,
    ) {
        super(`Invalid input for ${tool}`);
    }
}

/**
 * Answers 400 with the validation issues, so the agent can correct its call.
 * Matched on this package's own error class: a consuming service may load a
 * different copy of @nestjs/common, whose HttpException this would not be.
 */
@Catch(ToolInputError)
export class ToolInputErrorFilter implements ExceptionFilter {
    catch(error: ToolInputError, host: ArgumentsHost) {
        host.switchToHttp()
            .getResponse()
            .status(400)
            .json({ statusCode: 400, message: error.message, issues: error.issues });
    }
}

/**
 * Exposes a controller method as an agent tool at `POST <prefix>/<name>`.
 * The controller is expected to be mounted at `api/agent`.
 */
export function Tool(definition: ToolDefinition) {
    registry.set(definition.name, definition);
    return applyDecorators(Post(definition.name), HttpCode(200), UseFilters(new ToolInputErrorFilter()));
}

class ToolInputPipe implements PipeTransform {
    constructor(private readonly definition: ToolDefinition) {}

    transform(value: unknown) {
        const parsed = this.definition.input.safeParse(value ?? {});
        if (!parsed.success) {
            throw new ToolInputError(
                this.definition.name,
                parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })),
            );
        }
        return parsed.data;
    }
}

/** The validated request body of a tool route. */
export function ToolInput(definition: ToolDefinition) {
    return Body(new ToolInputPipe(definition));
}

export interface AgentOpenApiOptions {
    title: string;
    serverUrl: string;
    outFile: string;
    version?: string;
}

/**
 * Writes the OpenAPI 3.0 description the gateway turns into MCP tools, built
 * from every `@Tool` registered so far, so routes and spec share one source.
 */
export function emitAgentOpenApi(options: AgentOpenApiOptions): string[] {
    const tools = [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
    const paths = Object.fromEntries(
        tools.map(tool => [
            `/api/agent/${tool.name}`,
            {
                post: {
                    operationId: tool.name,
                    summary: tool.description.split(/(?<=\.)\s/)[0],
                    description: tool.description,
                    requestBody: {
                        required: true,
                        content: { 'application/json': { schema: toOpenApiSchema(tool.input) } },
                    },
                    responses: {
                        '200': {
                            description: 'Tool result',
                            content: { 'application/json': { schema: { type: 'object' } } },
                        },
                    },
                },
            },
        ]),
    );
    const document = {
        openapi: '3.0.3',
        info: { title: options.title, version: options.version ?? '1.0.0' },
        servers: [{ url: options.serverUrl }],
        paths,
    };
    mkdirSync(dirname(options.outFile), { recursive: true });
    writeFileSync(options.outFile, JSON.stringify(document, null, 2) + '\n');
    return tools.map(tool => tool.name);
}

/**
 * Keywords that mean different things in OpenAPI 3.0 and JSON Schema 2020-12,
 * or that the gateways do not translate. A tool's schema reaches the model as
 * JSON Schema 2020-12 (Bedrock rejects anything else), so it must use only the
 * subset both agree on.
 */
const UNPORTABLE_KEYWORDS = ['exclusiveMinimum', 'exclusiveMaximum', 'nullable', 'anyOf', 'oneOf', 'allOf', '$ref', 'const'];

function toOpenApiSchema(input: z.ZodType) {
    const { $schema: _ignored, ...schema } = z.toJSONSchema(input, { target: 'openapi-3.0', io: 'input' }) as Record<
        string,
        unknown
    >;
    const found = UNPORTABLE_KEYWORDS.filter(keyword => JSON.stringify(schema).includes(`"${keyword}"`));
    if (found.length) {
        throw new Error(
            `Tool schema uses ${found.join(', ')}, which the model cannot accept. ` +
                'Use min/max instead of positive()/gt(), and optional() instead of nullable() or unions.',
        );
    }
    return schema;
}
