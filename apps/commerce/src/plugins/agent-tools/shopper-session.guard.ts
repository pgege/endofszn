import {
    CanActivate,
    createParamDecorator,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { RequestContext } from '@vendure/core';
import { Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { AssistantSessionService } from '../assistant/services/assistant-session.service';
import { bearerToken, ShopperSessionResolver } from '../tenancy/shopper-session';

type ShopperRequest = Request & { shopperCtx?: RequestContext };

/**
 * Turns the shopper session the gateway forwards into a shop RequestContext in
 * that shopper's own store.
 *
 * Locally, lcgw passes the session through in `Authorization`. On AWS the
 * managed gateway replaces `Authorization` with its own credential, so the
 * session rides in `x-shopper-session` and the gateway proves itself with
 * `x-gateway-key`; when GATEWAY_API_KEY is set, that key is required.
 */
@Injectable()
export class ShopperSessionGuard implements CanActivate {
    constructor(
        private resolver: ShopperSessionResolver,
        private assistants: AssistantSessionService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest<ShopperRequest>();
        const sessionToken = this.sessionToken(req);
        if (!sessionToken) {
            throw new UnauthorizedException('No shopper session was forwarded');
        }
        const resolved = await this.resolver.resolve(sessionToken);
        if (resolved === 'expired') {
            throw new UnauthorizedException('The shopper session has expired or was signed out');
        }
        if (resolved === 'not-a-shopper') {
            throw new ForbiddenException('The session does not belong to a store shopper');
        }
        if ((await this.assistants.assistantOf(resolved.session)) === 'expired') {
            throw new UnauthorizedException('The assistant session has expired');
        }
        req.shopperCtx = this.resolver.context(req, resolved);
        return true;
    }

    private sessionToken(req: Request): string | undefined {
        const gatewayKey = process.env.GATEWAY_API_KEY;
        if (gatewayKey) {
            const presented = req.header('x-gateway-key') ?? '';
            if (!sameSecret(presented, gatewayKey)) {
                throw new UnauthorizedException('Unknown caller');
            }
            return req.header('x-shopper-session') || undefined;
        }
        return bearerToken(req);
    }
}

function sameSecret(presented: string, expected: string): boolean {
    const a = Buffer.from(presented);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

/** The shop RequestContext that ShopperSessionGuard built for this request. */
export const ShopperCtx = createParamDecorator(
    (_data: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<ShopperRequest>().shopperCtx,
);
