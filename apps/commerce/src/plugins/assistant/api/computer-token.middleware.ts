import { Injectable, NestMiddleware } from '@nestjs/common';
import { Channel, SessionService, TransactionalConnection } from '@vendure/core';
import type { NextFunction, Request, Response } from 'express';
import { AssistantSessionService } from '../services/assistant-session.service';

/** What a call from an agent's computer carries, attached to the request by ComputerTokenMiddleware. */
export interface ComputerCall {
    scriptRun: string;
    toolCall: string;
    /** The person approved the whole command before it ran, so its changes go through without per-call approval. */
    mayChange: boolean;
}

export type ComputerRequest = Request & { endofsznComputer?: ComputerCall };

interface TokenOwner {
    actingFor: string;
    run: string;
    toolCall: string;
    scriptRun: string;
    mayChange: boolean;
}

const COMMAND_TOKEN = /^Bearer\s+(kwt_[A-Za-z0-9_-]+)$/i;
const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

/**
 * Agents' computers call commerce (the Admin API, file downloads) with their command's token, which lasts one command.
 * This middleware asks the workspace service whose call the token carries, then lets the request through as that
 * person's assistant session in their store, so permissions, the deny list, approvals and the activity log apply as for
 * any assistant call. The command's approval rides on the request object only: nothing a caller sends can claim it.
 */
@Injectable()
export class ComputerTokenMiddleware implements NestMiddleware {
    constructor(
        private connection: TransactionalConnection,
        private sessions: SessionService,
        private assistants: AssistantSessionService,
    ) {}

    async use(req: ComputerRequest, res: Response, next: NextFunction): Promise<void> {
        const token = COMMAND_TOKEN.exec(req.header('authorization') ?? '')?.[1];
        if (!token) return next();
        const refuse = (message: string) => res.status(401).json({ errors: [{ message, extensions: { code: 'UNAUTHORIZED' } }] });
        const owner = await this.resolve(token);
        if (!owner) {
            refuse('This command token has ended (its command finished) or was never issued.');
            return;
        }
        const assistant = await this.assistants.assistantOf(await this.sessions.getSessionFromToken(owner.actingFor));
        if (!assistant || assistant === 'expired') {
            refuse("The person's sign-in has ended. Tell them to sign in again, then carry on.");
            return;
        }
        const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: assistant.channelId } });
        if (!store) {
            refuse('The store is gone.');
            return;
        }
        req.headers.authorization = `Bearer ${owner.actingFor}`;
        req.headers['vendure-token'] = store.token;
        req.headers['x-endofszn-run-id'] = owner.run.slice(0, 100);
        req.headers['x-endofszn-tool-call-id'] = owner.toolCall.slice(0, 100);
        delete req.headers['x-endofszn-turn-id'];
        req.endofsznComputer = { scriptRun: owner.scriptRun, toolCall: owner.toolCall, mayChange: owner.mayChange };
        next();
    }

    private async resolve(token: string): Promise<TokenOwner | null> {
        const response = await fetch(`${WORKSPACE_URL()}/internal/workspace/tokens/resolve`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            body: JSON.stringify({ token }),
            signal: AbortSignal.timeout(5000),
        }).catch(() => null);
        return response?.ok ? ((await response.json()) as TokenOwner) : null;
    }
}
