import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { ForbiddenError, internal_getRequestContext } from '@vendure/core';
import { identifierBelongsToChannel, isMerchantChannel } from './tenant-identity';

/**
 * Keeps every shop request inside one merchant: no shopping on the default
 * channel (it contains every merchant's catalog), and a session only works on
 * the channel its customer belongs to. Vendure moves a session to whichever
 * channel a request names, so the binding is the session user's channel-scoped
 * identifier, not its active channel.
 */
@Injectable()
export class TenantScopeInterceptor implements NestInterceptor {
    intercept(context: ExecutionContext, next: CallHandler) {
        if (context.getType<string>() === 'graphql') {
            const req = context.getArgByIndex(2)?.req;
            const ctx = req ? internal_getRequestContext(req, context) : undefined;
            if (ctx?.apiType === 'shop') {
                if (!isMerchantChannel(ctx)) {
                    throw new ForbiddenError();
                }
                const identifier = ctx.session?.user?.identifier;
                if (identifier && !identifierBelongsToChannel(identifier, ctx.channel.code)) {
                    throw new ForbiddenError();
                }
            }
        }
        return next.handle();
    }
}
