import type { ApolloServerPlugin, GraphQLRequestListener } from '@apollo/server';
import { ChannelService, ID, SessionService } from '@vendure/core';
import { GraphQLError } from 'graphql';
import { bearerToken } from '../../tenancy/shopper-session';
import { AssistantActor } from '../entities/assistant-session.entity';
import { kindOf } from '../approval-policy';
import { DENIED_MUTATIONS, fragmentsOf, rootFields } from '../mcp/limits';
import { AssistantApprovalService } from '../services/assistant-approval.service';
import { AssistantSessionService } from '../services/assistant-session.service';
import type { ComputerRequest } from './computer-token.middleware';

export interface AssistantRequestInfo {
    assistantSessionId: ID;
    actor: AssistantActor;
    userId: ID;
    conversation: string;
    approvalId?: ID;
    runId?: string;
    turnId?: string;
    toolCallId?: string;
    /** Set for a call from an agent's computer: the script run it belongs to (approved as a whole, or read-only). */
    scriptRun?: string;
}

export type AssistantRequest = ComputerRequest & { endofsznAssistant?: AssistantRequestInfo };


interface GuardServices {
    sessionService: SessionService;
    channelService: ChannelService;
    assistants: AssistantSessionService;
    approvals: AssistantApprovalService;
}

export class AssistantGuardPlugin implements ApolloServerPlugin {
    private services?: GuardServices;

    init(services: GuardServices): void {
        this.services = services;
    }

    async requestDidStart(): Promise<GraphQLRequestListener<Record<string, unknown>>> {
        return {
            didResolveOperation: async ({ contextValue, operation, document, request }) => {
                const req = (contextValue as { req?: AssistantRequest }).req;
                const token = req && bearerToken(req);
                if (!req || !token || !this.services) {
                    return;
                }
                const { sessionService, channelService, assistants, approvals } = this.services;
                const assistant = await assistants.assistantOf(await sessionService.getSessionFromToken(token));
                if (!assistant) {
                    return;
                }
                if (assistant === 'expired') {
                    throw new GraphQLError("The person's sign-in has ended (they signed out, or it timed out). Tell them to sign in again, then ask you to carry on; nothing done so far is lost.", { extensions: { code: 'FORBIDDEN' } });
                }
                // An assistant works in the one store its chat is in: a request naming another store (even one the
                // person can also open) is refused, reads included. Computers and the MCP tools always send the chat's store.
                const store = await channelService.getChannelFromToken(req.header('vendure-token') ?? '');
                if (String(store.id) !== String(assistant.channelId)) {
                    throw new GraphQLError("The assistant works only in this chat's store. Start a chat in the other store to work there.", {
                        extensions: { code: 'FORBIDDEN' },
                    });
                }
                const info: AssistantRequestInfo = {
                    assistantSessionId: assistant.id,
                    actor: assistant.actor,
                    userId: assistant.userId,
                    conversation: assistant.conversation,
                    runId: req.header('x-endofszn-run-id')?.slice(0, 100),
                    turnId: req.header('x-endofszn-turn-id')?.slice(0, 100),
                    toolCallId: req.header('x-endofszn-tool-call-id')?.slice(0, 100),
                };
                const computer = req.endofsznComputer;
                if (computer) info.scriptRun = computer.scriptRun;
                if (operation?.operation === 'mutation') {
                    const denied = rootFields(operation, fragmentsOf(document)).filter(field => DENIED_MUTATIONS.has(field));
                    if (denied.length) {
                        throw new GraphQLError(`${denied.join(', ')} is not available to the assistant`, { extensions: { code: 'FORBIDDEN' } });
                    }
                    // A call from an agent's computer: the person approved the whole command before it ran (or it was
                    // read as not changing anything, so a change is refused). No per-call approval inside a command.
                    if (computer) {
                        const api = req.originalUrl.replace(/^\/+/, '').startsWith('shop-api') ? 'shop' : 'admin';
                        const free = rootFields(operation, fragmentsOf(document)).every(field => kindOf(api, field)?.scopes === 'never');
                        if (!computer.mayChange && !free) {
                            throw new GraphQLError("This command wasn't approved to change the store (nothing in it was written as a change). Run the change as its own command so the person is asked first.", {
                                extensions: { code: 'NOT_APPROVED' },
                            });
                        }
                        req.endofsznAssistant = info;
                        return;
                    }
                    const api = req.originalUrl.replace(/^\/+/, '').startsWith('shop-api') ? 'shop' : 'admin';
                    const result = await approvals.check({
                        api,
                        userId: assistant.userId,
                        conversation: assistant.conversation,
                        store,
                        document,
                        variables: (request.variables as Record<string, unknown> | undefined) ?? {},
                    });
                    if ('refused' in result) {
                        throw new GraphQLError(result.refused, { extensions: { code: 'FORBIDDEN' } });
                    }
                    if (!result.allowed) {
                        throw new GraphQLError(`This change needs the person's approval: ${result.request.message}`, {
                            extensions: { code: 'APPROVAL_REQUIRED', approval: result.request },
                        });
                    }
                    info.approvalId = result.approvalId;
                }
                req.endofsznAssistant = info;
            },
        };
    }
}
