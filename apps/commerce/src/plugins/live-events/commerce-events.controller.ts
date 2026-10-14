import { Controller, MessageEvent, Sse } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import { Allow, Ctx, CustomerService, ForbiddenError, Permission, RequestContext } from '@vendure/core';
import { from, Observable, switchMap, throwError } from 'rxjs';
import { identifierBelongsToChannel } from '../tenancy/tenant-identity';

/**
 * The signed-in shopper's live UI stream. A browser opens it with
 * `new EventSource('/api/commerce/events?vendure-token=<channel token>', { withCredentials: true })`,
 * so the store comes from the query string and the shopper from the session cookie.
 */
@Controller('api/commerce')
export class CommerceEventsController {
    constructor(
        private live: LiveEventsService,
        private customerService: CustomerService,
    ) {}

    @Sse('events')
    @Allow(Permission.Owner)
    events(@Ctx() ctx: RequestContext): Observable<MessageEvent> {
        const identifier = ctx.session?.user?.identifier;
        if (!ctx.activeUserId || !identifier || !identifierBelongsToChannel(identifier, ctx.channel.code)) {
            throw new ForbiddenError();
        }
        const store = ctx.channel.code;
        return from(this.customerService.findOneByUserId(ctx, ctx.activeUserId)).pipe(
            switchMap(customer =>
                customer
                    ? this.live.stream([`${store}:customer:${customer.id}`, `${store}:catalog`])
                    : throwError(() => new ForbiddenError()),
            ),
        );
    }
}
