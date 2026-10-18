import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    AuthenticatedSession,
    CachedSession,
    Channel,
    ConfigService,
    ID,
    idsAreEqual,
    Permission,
    RequestContextService,
    Session,
    SessionService,
    TransactionalConnection,
    User,
    UserInputError,
} from '@vendure/core';
import { In, IsNull, LessThan, MoreThan } from 'typeorm';
import { AssistantActor, AssistantSession } from '../entities/assistant-session.entity';
import { StudioClient } from '../../studio/services/studio-client';

export const ASSISTANT_STRATEGY = 'endofszn-assistant';
const LIFETIME_MS = 15 * 60_000;
const REUSE_MARGIN_MS = 2 * 60_000;
const MAX_KNOWN = 5_000;
const ACTOR_API: Record<AssistantActor, 'admin' | 'shop'> = {
    'merchant-assistant': 'admin',
    'shopper-assistant': 'shop',
    'builder-assistant': 'admin',
};

export const MANAGE_STORE = 'ManageStore';

export interface AssistantSessionRequest {
    parentToken: string;
    actor: AssistantActor;
    conversation: string;
    store?: string;
    runtime?: string;
    design?: string;
}

export function managesStore(user: { channelPermissions: Array<{ id: ID; permissions: string[] }> }, store: Channel): boolean {
    return user.channelPermissions.some(
        channel => (idsAreEqual(channel.id, store.id) && channel.permissions.includes(MANAGE_STORE)) || channel.permissions.includes(Permission.SuperAdmin),
    );
}

export interface IssuedAssistantSession {
    token: string;
    expiresAt: Date;
    store: string;
}

export function isAssistantActor(value: unknown): value is AssistantActor {
    return typeof value === 'string' && value in ACTOR_API;
}

@Injectable()
export class AssistantSessionService {
    private readonly known = new Map<string, AssistantSession | null>();

    constructor(
        private connection: TransactionalConnection,
        private sessionService: SessionService,
        private requestContextService: RequestContextService,
        private configService: ConfigService,
        private studio: StudioClient,
    ) {}

    async exchange(request: AssistantSessionRequest): Promise<IssuedAssistantSession> {
        const conversation = request.conversation?.trim() ?? '';
        if (!conversation || conversation.length > 200) {
            throw new UserInputError('A conversation ID is 1 to 200 characters');
        }
        const parent = await this.sessionService.getSessionFromToken(request.parentToken);
        if (!parent?.user) {
            throw new UnauthorizedException('The session has expired or was signed out');
        }
        if (parent.authenticationStrategy === ASSISTANT_STRATEGY) {
            throw new ForbiddenException('An assistant session cannot start another one');
        }
        const apiType = ACTOR_API[request.actor];
        if (parent.apiType !== apiType) {
            throw new ForbiddenException(`The ${request.actor} works for ${apiType === 'admin' ? 'administrators' : 'shoppers'} only`);
        }
        const store = await this.defaultStore(parent, apiType, request.store);
        const design = request.actor === 'builder-assistant' ? await this.builderDesign(parent, store, request.design) : null;
        const reused = await this.reusable(parent, conversation, request.actor, store, design);
        if (reused) {
            return reused;
        }
        const ctx = await this.requestContextService.create({ apiType, channelOrToken: store.token });
        return this.connection.withTransaction(ctx, async tx => {
            const user = await this.connection
                .getRepository(tx, User)
                .findOne({ where: { id: parent.user!.id }, relations: { roles: { channels: true } } });
            if (!user) {
                throw new UnauthorizedException('The session has expired or was signed out');
            }
            const session = await this.sessionService.createNewAuthenticatedSession(tx, user, ASSISTANT_STRATEGY, undefined, apiType);
            const expiresAt = new Date(Date.now() + LIFETIME_MS);
            await this.connection.getRepository(tx, AuthenticatedSession).update(session.id, { expires: expiresAt });
            session.expires = expiresAt;
            await this.configService.authOptions.sessionCacheStrategy.set(this.sessionService.serializeSession(session));
            await this.connection.getRepository(tx, AssistantSession).save(
                new AssistantSession({
                    sessionId: session.id,
                    actor: request.actor,
                    runtime: request.runtime?.slice(0, 255) || null,
                    parentSessionId: Number(parent.id),
                    userId: user.id,
                    conversation,
                    design,
                    channelId: store.id,
                    expiresAt,
                }),
            );
            return { token: session.token, expiresAt, store: store.code };
        });
    }

    private async builderDesign(parent: CachedSession, store: Channel, design: string | undefined): Promise<string> {
        if (!managesStore(parent.user!, store)) {
            throw new ForbiddenException("Only the store's owners can use the builder");
        }
        if (!design || !(await this.studio.designInStore(store.code, design))) {
            throw new ForbiddenException('Open the Storefront studio on one of this store’s designs first');
        }
        return design;
    }

    async assistantOf(session: Pick<CachedSession, 'id' | 'authenticationStrategy'> | undefined): Promise<AssistantSession | 'expired' | null> {
        if (!session || session.authenticationStrategy !== ASSISTANT_STRATEGY) {
            return null;
        }
        const key = String(session.id);
        let record = this.known.get(key);
        if (record === undefined) {
            record = await this.connection.rawConnection.getRepository(AssistantSession).findOne({ where: { sessionId: session.id } });
            if (this.known.size >= MAX_KNOWN) {
                this.known.clear();
            }
            this.known.set(key, record);
        }
        return record && record.expiresAt.getTime() > Date.now() ? record : 'expired';
    }

    async revokeForParent(parentSessionId: ID): Promise<void> {
        const records = await this.connection.rawConnection
            .getRepository(AssistantSession)
            .find({ where: { parentSessionId: Number(parentSessionId) }, select: { sessionId: true } });
        await this.endSessions(records.map(record => record.sessionId));
    }

    async cleanExpired(): Promise<number> {
        const records = await this.connection.rawConnection
            .getRepository(AssistantSession)
            .find({ where: { expiresAt: LessThan(new Date()) }, select: { sessionId: true }, take: 500 });
        await this.endSessions(records.map(record => record.sessionId));
        return records.length;
    }

    private async endSessions(sessionIds: ID[]): Promise<void> {
        if (!sessionIds.length) {
            return;
        }
        const sessions = this.connection.rawConnection.getRepository(Session);
        const tokens = await sessions.find({ where: { id: In(sessionIds) }, select: { id: true, token: true } });
        await sessions.delete({ id: In(sessionIds) });
        const cache = this.configService.authOptions.sessionCacheStrategy;
        await Promise.all(tokens.map(session => cache.delete(session.token)));
    }

    private async reusable(
        parent: CachedSession,
        conversation: string,
        actor: AssistantActor,
        store: Channel,
        design: string | null,
    ): Promise<IssuedAssistantSession | undefined> {
        const found = await this.connection.rawConnection.getRepository(AssistantSession).findOne({
            where: {
                parentSessionId: Number(parent.id),
                conversation,
                actor,
                channelId: store.id,
                design: design ?? IsNull(),
                expiresAt: MoreThan(new Date(Date.now() + REUSE_MARGIN_MS)),
            },
            relations: { session: true },
            order: { expiresAt: 'DESC' },
        });
        return found?.session && !found.session.invalidated
            ? { token: found.session.token, expiresAt: found.expiresAt, store: store.code }
            : undefined;
    }

    private async defaultStore(parent: CachedSession, apiType: 'admin' | 'shop', requested?: string): Promise<Channel> {
        const channels = this.connection.rawConnection.getRepository(Channel);
        const user = parent.user!;
        if (apiType === 'shop') {
            const code = user.identifier.includes(':') ? user.identifier.slice(0, user.identifier.indexOf(':')) : '';
            const store = code && code !== DEFAULT_CHANNEL_CODE ? await channels.findOne({ where: { code } }) : null;
            if (!store || (requested && requested !== store.code && requested !== store.token)) {
                throw new ForbiddenException('The session does not belong to this store');
            }
            return store;
        }
        const store = requested ? await channels.findOne({ where: [{ token: requested }, { code: requested }] }) : null;
        if (!store || store.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Select a store first');
        }
        const allowed = user.channelPermissions.some(
            channel => idsAreEqual(channel.id, store.id) || channel.permissions.includes(Permission.SuperAdmin),
        );
        if (!allowed) {
            throw new ForbiddenException('The session has no access to this store');
        }
        return store;
    }
}
