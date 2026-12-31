import { BadRequestException, Controller, ForbiddenException, Get } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { AdministratorService, Allow, Ctx, idsAreEqual, Permission, RequestContext } from '@vendure/core';

const ASSISTANT_STRATEGY = 'endofszn-assistant';

@Controller('api/commerce')
export class AdminSessionController {
    constructor(private administratorService: AdministratorService) {}

    @Get('admin-session')
    @Allow(Permission.Authenticated)
    async adminSession(@Ctx() ctx: RequestContext) {
        const session = ctx.session;
        if (!session?.user || session.apiType !== 'admin' || session.authenticationStrategy === ASSISTANT_STRATEGY) {
            throw new ForbiddenException('Not an administrator session');
        }
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new BadRequestException('Select a store first');
        }
        const allowed = session.user.channelPermissions.some(
            channel => idsAreEqual(channel.id, ctx.channelId) || channel.permissions.includes(Permission.SuperAdmin),
        );
        if (!allowed) {
            throw new ForbiddenException('The session has no access to this store');
        }
        const administrator = await this.administratorService.findOneByUserId(ctx, session.user.id);
        if (!administrator) {
            throw new ForbiddenException('Not an administrator session');
        }
        return {
            administrator_id: String(administrator.id),
            user_id: String(session.user.id),
            email: administrator.emailAddress,
            name: `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress,
            store: ctx.channel.code,
        };
    }
}
