import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { internal_getRequestContext } from '@vendure/core';
import { GraphQLError, GraphQLResolveInfo } from 'graphql';
import { from, Observable, switchMap } from 'rxjs';
import { clientAddress } from '../../client-address';
import { SHOP_LIMITS, ShopLimitsService } from './services/shop-limits.service';

@Injectable()
export class ShopLimitsInterceptor implements NestInterceptor {
    constructor(private limits: ShopLimitsService) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        if (context.getType<string>() !== 'graphql') {
            return next.handle();
        }
        const info = context.getArgByIndex(3) as GraphQLResolveInfo | undefined;
        const root = info?.parentType?.name === 'Query' || info?.parentType?.name === 'Mutation';
        if (!info || !root || !(info.fieldName in SHOP_LIMITS)) {
            return next.handle();
        }
        const req = context.getArgByIndex(2)?.req;
        const ctx = req ? internal_getRequestContext(req, context) : undefined;
        if (ctx?.apiType !== 'shop') {
            return next.handle();
        }
        const key = ctx.session?.id != null ? `session:${String(ctx.session.id)}` : `address:${String(clientAddress(req))}`;
        return from(this.limits.allow(info.fieldName, key)).pipe(
            switchMap(allowed => {
                if (!allowed) {
                    throw new GraphQLError('Too many attempts. Please wait a few minutes and try again.', {
                        extensions: { code: 'TOO_MANY_REQUESTS' },
                    });
                }
                return next.handle();
            }),
        );
    }
}
