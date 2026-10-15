import { Injectable } from '@nestjs/common';
import { AuthenticatedSession, ConfigService, ID, RequestContext, TransactionalConnection } from '@vendure/core';

@Injectable()
export class TenantSessionsService {
    constructor(
        private connection: TransactionalConnection,
        private configService: ConfigService,
    ) {}

    async refreshUser(ctx: RequestContext, userId: ID): Promise<void> {
        const sessions = await this.connection
            .getRepository(ctx, AuthenticatedSession)
            .find({ where: { user: { id: userId } }, select: { id: true, token: true } });
        const cache = this.configService.authOptions.sessionCacheStrategy;
        await Promise.all(sessions.map(session => cache.delete(session.token)));
    }
}
