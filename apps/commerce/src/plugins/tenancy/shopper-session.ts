import { Injectable, Module } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    CachedSession,
    Channel,
    ChannelService,
    PluginCommonModule,
    RequestContext,
    SessionService,
    TransactionalConnection,
} from '@vendure/core';
import { Request } from 'express';

const TOKEN_CACHE_MS = 60_000;

export interface ResolvedShopper {
    session: CachedSession;
    channel: Channel;
}

@Injectable()
export class ShopperSessionResolver {
    private readonly channelTokens = new Map<string, { token: string; expires: number }>();

    constructor(
        private sessionService: SessionService,
        private channelService: ChannelService,
        private connection: TransactionalConnection,
    ) {}

    async resolve(sessionToken: string): Promise<ResolvedShopper | 'expired' | 'not-a-shopper'> {
        const session = await this.sessionService.getSessionFromToken(sessionToken);
        if (!session?.user) {
            return 'expired';
        }
        if (session.apiType && session.apiType !== 'shop') {
            return 'not-a-shopper';
        }
        const channel = await this.channelForIdentifier(session.user.identifier);
        return channel ? { session, channel } : 'not-a-shopper';
    }

    context(req: Request, { session, channel }: ResolvedShopper): RequestContext {
        return new RequestContext({
            req,
            apiType: 'shop',
            channel,
            session,
            languageCode: channel.defaultLanguageCode,
            currencyCode: channel.defaultCurrencyCode,
            isAuthorized: true,
            authorizedAsOwnerOnly: true,
        });
    }

    private async channelForIdentifier(identifier: string): Promise<Channel | undefined> {
        const code = identifier.includes(':') ? identifier.slice(0, identifier.indexOf(':')) : '';
        if (!code || code === DEFAULT_CHANNEL_CODE) {
            return undefined;
        }
        const cached = this.channelTokens.get(code);
        let token = cached && cached.expires > Date.now() ? cached.token : undefined;
        if (!token) {
            const channel = await this.connection.rawConnection
                .getRepository(Channel)
                .findOne({ where: { code }, select: { id: true, token: true } });
            if (!channel) {
                return undefined;
            }
            token = channel.token;
            this.channelTokens.set(code, { token, expires: Date.now() + TOKEN_CACHE_MS });
        }
        return this.channelService.getChannelFromToken(token);
    }
}

export function bearerToken(req: Request): string | undefined {
    const authorization = req.header('authorization') ?? '';
    return authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7).trim() || undefined : undefined;
}

@Module({
    imports: [PluginCommonModule],
    providers: [ShopperSessionResolver],
    exports: [ShopperSessionResolver],
})
export class ShopperSessionModule {}
