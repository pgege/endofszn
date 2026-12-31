import { Body, Controller, HttpCode, HttpException, Post, Req } from '@nestjs/common';
import { makeExecutableSchema } from '@graphql-tools/schema';
import { BASE, SCHEMA } from '@endofszn/messaging-contract';
import type { Request } from 'express';
import { graphql, GraphQLScalarType, Kind, type GraphQLError } from 'graphql';
import { MessagingResolvers } from '../graphql/resolvers';
import { logLine } from '../logging';
import { callerFrom } from './caller';

const DateTime = new GraphQLScalarType({
  name: 'DateTime',
  serialize: value => (value instanceof Date ? value.toISOString() : String(value)),
  parseValue: value => new Date(String(value)),
  parseLiteral: ast => (ast.kind === Kind.STRING ? new Date(ast.value) : null),
});
const JSONScalar = new GraphQLScalarType({ name: 'JSON', serialize: value => value, parseValue: value => value });

/** What a resolver's error tells the caller: people's mistakes keep their message, our faults don't leak details. */
function codeOf(error: GraphQLError): { message: string; code: string } {
  const original = error.originalError;
  if (original instanceof HttpException) {
    const status = original.getStatus();
    const code = status === 400 ? 'BAD_USER_INPUT' : status === 401 || status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL';
    return { message: original.message, code };
  }
  if (!original) return { message: error.message, code: 'BAD_USER_INPUT' };
  logLine('error', { context: 'graphql', message: `${error.path?.join('.') ?? 'query'}: ${original.message}`, trace: original.stack });
  return { message: 'Messaging had a problem answering. Try again in a moment.', code: 'INTERNAL' };
}

/**
 * The messaging GraphQL at the internal address commerce forwards to. Only commerce can reach it (private network
 * and the internal key); commerce has already checked the person's permissions in the store it names.
 */
@Controller('internal/messaging')
export class GraphqlController {
  private schema;

  constructor(resolvers: MessagingResolvers) {
    this.schema = makeExecutableSchema({
      typeDefs: [BASE, SCHEMA],
      resolvers: { Query: resolvers.query, Mutation: resolvers.mutation, DateTime, JSON: JSONScalar } as never,
    });
  }

  @Post('graphql')
  @HttpCode(200)
  async run(@Req() request: Request, @Body() body: { query: string; variables?: Record<string, unknown> }): Promise<{ data: unknown; errors?: Array<{ message: string; path?: readonly (string | number)[]; extensions: { code: string } }> }> {
    const caller = callerFrom(request.headers);
    const result = await graphql({ schema: this.schema, source: body.query, variableValues: body.variables ?? {}, contextValue: caller });
    return {
      data: result.data ?? null,
      ...(result.errors?.length ? { errors: result.errors.map(error => {
        const { message, code } = codeOf(error);
        return { message, path: error.path, extensions: { code } };
      }) } : {}),
    };
  }
}
