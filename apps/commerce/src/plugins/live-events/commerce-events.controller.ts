import { Controller, MessageEvent, Sse } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Allow, Ctx, CustomerService, ForbiddenError, idsAreEqual, Permission, RequestContext } from '@vendure/core';
import { from, Observable, switchMap, throwError } from 'rxjs';
import { identifierBelongsToChannel } from '../tenancy/tenant-identity';

const ASSISTANT_STRATEGY = 'endofszn-assistant';

/**
 * Live UI streams. A browser opens one with
 * `new EventSource('/api/commerce/events?vendure-token=<channel token>', { withCredentials: true })`,
 * so the store comes from the query string and the person from the session cookie.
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

    @Sse('events/admin')
    @Allow(Permission.Authenticated)
    adminEvents(@Ctx() ctx: RequestContext): Observable<MessageEvent> {
        const session = ctx.session;
        const inStore =
            ctx.channel.code !== DEFAULT_CHANNEL_CODE &&
            !!session?.user?.channelPermissions.some(
                channel => idsAreEqual(channel.id, ctx.channelId) || channel.permissions.includes(Permission.SuperAdmin),
            );
        if (session?.apiType !== 'admin' || session.authenticationStrategy === ASSISTANT_STRATEGY || !inStore) {
            throw new ForbiddenError();
        }
        // The store's changes, plus this person's own (their notification inbox, kept by the messaging service).
        return from(this.live.stream([`${ctx.channel.code}:admin`, `${ctx.channel.code}:person:${session.user!.id}`]));
    }
}
