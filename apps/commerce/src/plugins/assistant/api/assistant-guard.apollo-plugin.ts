import type { ApolloServerPlugin, GraphQLRequestListener } from '@apollo/server';
import { SessionService } from '@vendure/core';
import { Request } from 'express';
import { GraphQLError } from 'graphql';
import { bearerToken } from '../../tenancy/shopper-session';
import { DENIED_MUTATIONS, fragmentsOf, rootFields } from '../mcp/limits';
import { AssistantSessionService } from '../services/assistant-session.service';

export class AssistantGuardPlugin implements ApolloServerPlugin {
    private sessionService?: SessionService;
    private assistants?: AssistantSessionService;

    init(sessionService: SessionService, assistants: AssistantSessionService): void {
        this.sessionService = sessionService;
        this.assistants = assistants;
    }

    async requestDidStart(): Promise<GraphQLRequestListener<Record<string, unknown>>> {
        return {
            didResolveOperation: async ({ contextValue, operation, document }) => {
                const req = (contextValue as { req?: Request }).req;
                const token = req && bearerToken(req);
                if (!token || !this.sessionService || !this.assistants) {
                    return;
                }
                const assistant = await this.assistants.assistantOf(await this.sessionService.getSessionFromToken(token));
                if (!assistant) {
                    return;
                }
                if (assistant === 'expired') {
                    throw new GraphQLError('The assistant session has expired', { extensions: { code: 'FORBIDDEN' } });
                }
                if (operation?.operation === 'mutation') {
                    const denied = rootFields(operation, fragmentsOf(document)).filter(field => DENIED_MUTATIONS.has(field));
                    if (denied.length) {
                        throw new GraphQLError(`${denied.join(', ')} is not available to the assistant`, { extensions: { code: 'FORBIDDEN' } });
                    }
                }
            },
        };
    }
}
