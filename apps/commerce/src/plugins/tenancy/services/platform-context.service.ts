import { Injectable } from '@nestjs/common';
import { ConfigService, RequestContext, RequestContextService, TransactionalConnection, User } from '@vendure/core';

@Injectable()
export class PlatformContextService {
    constructor(
        private connection: TransactionalConnection,
        private configService: ConfigService,
        private requestContextService: RequestContextService,
    ) {}

    async superadmin(): Promise<RequestContext> {
        const identifier = this.configService.authOptions.superadminCredentials?.identifier ?? 'superadmin';
        const superadmin = await this.connection.rawConnection
            .getRepository(User)
            .findOne({ where: { identifier }, relations: { roles: { channels: true } } });
        if (!superadmin) {
            throw new Error('The superadmin user does not exist yet. Start the commerce server once to create it.');
        }
        return this.requestContextService.create({ apiType: 'admin', user: superadmin });
    }
}
