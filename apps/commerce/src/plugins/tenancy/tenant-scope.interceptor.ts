import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { ForbiddenError, internal_getRequestContext, Permission, RequestContext } from '@vendure/core';
import { GraphQLResolveInfo } from 'graphql';
import { of } from 'rxjs';
import { identifierBelongsToChannel, isMerchantChannel } from './tenant-identity';

const NO_CHANNEL = '-1';
const SHARED_BETWEEN_STORES = new Set([
    'customerGroups',
    'customerGroup',
    'tag',
    'tags',
    'createCustomerGroup',
    'updateCustomerGroup',
    'deleteCustomerGroup',
    'deleteCustomerGroups',
    'addCustomersToGroup',
    'removeCustomersFromGroup',
    'createTag',
    'updateTag',
    'deleteTag',
]);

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
            if (ctx?.apiType === 'admin') {
                const info = context.getArgByIndex(3) as GraphQLResolveInfo | undefined;
                const root = info?.parentType?.name === 'Query' || info?.parentType?.name === 'Mutation';
                if (root && SHARED_BETWEEN_STORES.has(info.fieldName) && ownStoreIds(ctx)) {
                    throw new ForbiddenError();
                }
                const field = info?.parentType?.name === 'Query' ? info.fieldName : undefined;
                const stores = field === 'channels' || field === 'channel' ? ownStoreIds(ctx) : null;
                if (stores) {
                    const args = context.getArgByIndex(1) as { id?: string; options?: { filter?: Record<string, unknown> } };
                    if (field === 'channel') {
                        if (!stores.includes(String(args.id))) {
                            return of(null);
                        }
                    } else {
                        const own = { id: { in: stores.length ? stores : [NO_CHANNEL] } };
                        const filter = args.options?.filter;
                        args.options = { ...(args.options ?? {}), filter: filter ? { _and: [filter, own] } : own };
                    }
                }
            }
        }
        return next.handle();
    }
}

function ownStoreIds(ctx: RequestContext): string[] | null {
    const user = ctx.session?.user;
    if (!user) {
        return null;
    }
    if (user.channelPermissions.some(channel => channel.permissions.includes(Permission.SuperAdmin))) {
        return null;
    }
    return user.channelPermissions.filter(channel => channel.code !== DEFAULT_CHANNEL_CODE).map(channel => String(channel.id));
}
