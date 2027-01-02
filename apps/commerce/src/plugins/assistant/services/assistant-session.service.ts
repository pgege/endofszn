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
import { In, LessThan, MoreThan } from 'typeorm';
import { AssistantActor, AssistantSession } from '../entities/assistant-session.entity';

export const ASSISTANT_STRATEGY = 'endofszn-assistant';
/**
 * An assistant session lives while it is used and while the person's sign-in lasts: every use moves its end to
 * IDLE_MS from now, so a run of any length keeps working, and one left unused, or whose person signed out, ends.
 * (It used to end 15 minutes after it was made, whatever the run was doing.)
 */
const IDLE_MS = Number(process.env.ASSISTANT_SESSION_IDLE_MINUTES ?? 15) * 60_000;
/** How often a session in use is written back: a burst of tool calls costs one write. */
const REFRESH_EVERY_MS = Math.min(60_000, IDLE_MS / 4);
const MAX_KNOWN = 5_000;
const ACTOR_API: Record<AssistantActor, 'admin' | 'shop'> = {
    'merchant-assistant': 'admin',
    'shopper-assistant': 'shop',
};


export interface AssistantSessionRequest {
    parentToken: string;
    actor: AssistantActor;
    conversation: string;
    store?: string;
    runtime?: string;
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
        const reused = await this.reusable(parent, conversation, request.actor, store);
        if (reused) {
            return reused;
        }
        return this.issue({ userId: parent.user.id, parentSessionId: Number(parent.id), actor: request.actor, conversation, store, runtime: request.runtime });
    }

    /**
     * A session for a run no one started from the browser (the assistant carrying on after a background task): it
     * continues the chat's last assistant session, as the same person in the same store, and only while the sign-in
     * that chat came from is still valid. The chat's live session is reused; an idle one is replaced. Null when the
     * person signed out or the sign-in ended: then the result waits for their next message.
     */
    async continueConversation(request: { conversation: string; actor: AssistantActor; runtime?: string }): Promise<(IssuedAssistantSession & { userId: ID }) | null> {
        const last = await this.connection.rawConnection.getRepository(AssistantSession).findOne({
            where: { conversation: request.conversation, actor: request.actor },
            relations: { session: true },
            order: { id: 'DESC' },
        });
        if (!last) {
            return null;
        }
        const parent = await this.connection.rawConnection
            .getRepository(Session)
            .findOne({ where: { id: last.parentSessionId }, select: { id: true, expires: true, invalidated: true } });
        if (!parent || parent.invalidated || parent.expires.getTime() <= Date.now()) {
            return null;
        }
        const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: last.channelId } });
        if (!store) {
            return null;
        }
        if (live(last) && last.session && !last.session.invalidated) {
            await this.keepGoing(last, true);
            this.known.delete(String(last.sessionId));
            return { token: last.session.token, expiresAt: last.expiresAt, store: store.code, userId: last.userId };
        }
        const issued = await this.issue({ userId: last.userId, parentSessionId: last.parentSessionId, actor: request.actor, conversation: request.conversation, store, runtime: request.runtime });
        return { ...issued, userId: last.userId };
    }

    /** The store and person a chat belongs to (its latest assistant session), for telling them about it. */
    async chatOwner(conversation: string): Promise<{ store: Channel; userId: ID } | null> {
        const last = await this.connection.rawConnection.getRepository(AssistantSession).findOne({ where: { conversation }, order: { id: 'DESC' } });
        const store = last ? await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: last.channelId } }) : null;
        return last && store ? { store, userId: last.userId } : null;
    }

    private async issue(request: { userId: ID; parentSessionId: number; actor: AssistantActor; conversation: string; store: Channel; runtime?: string }): Promise<IssuedAssistantSession> {
        const apiType = ACTOR_API[request.actor];
        const ctx = await this.requestContextService.create({ apiType, channelOrToken: request.store.token });
        return this.connection.withTransaction(ctx, async tx => {
            const user = await this.connection
                .getRepository(tx, User)
                .findOne({ where: { id: request.userId }, relations: { roles: { channels: true } } });
            if (!user) {
                throw new UnauthorizedException('The session has expired or was signed out');
            }
            const session = await this.sessionService.createNewAuthenticatedSession(tx, user, ASSISTANT_STRATEGY, undefined, apiType);
            const expiresAt = new Date(Date.now() + IDLE_MS);
            await this.connection.getRepository(tx, AuthenticatedSession).update(session.id, { expires: expiresAt });
            session.expires = expiresAt;
            await this.configService.authOptions.sessionCacheStrategy.set(this.sessionService.serializeSession(session));
            await this.connection.getRepository(tx, AssistantSession).save(
                new AssistantSession({
                    sessionId: session.id,
                    actor: request.actor,
                    runtime: request.runtime?.slice(0, 255) || null,
                    parentSessionId: request.parentSessionId,
                    userId: user.id,
                    conversation: request.conversation,
                    channelId: request.store.id,
                    expiresAt,
                }),
            );
            return { token: session.token, expiresAt, store: request.store.code };
        });
    }

    async assistantOf(session: Pick<CachedSession, 'id' | 'authenticationStrategy'> | undefined): Promise<AssistantSession | 'expired' | null> {
        if (!session || session.authenticationStrategy !== ASSISTANT_STRATEGY) {
            return null;
        }
        const key = String(session.id);
        let record = this.known.get(key);
        // What this task remembers may be behind: another task may have kept the session going since.
        if (record === undefined || (record && !live(record))) {
            record = await this.connection.rawConnection.getRepository(AssistantSession).findOne({ where: { sessionId: session.id } });
            if (this.known.size >= MAX_KNOWN) {
                this.known.clear();
            }
            this.known.set(key, record);
        }
        if (!record || !live(record) || !(await this.keepGoing(record))) {
            return 'expired';
        }
        return record;
    }

    /** Moves the session's end to IDLE_MS from now while the person's sign-in lasts; false once it has ended. */
    private async keepGoing(record: AssistantSession, parentChecked = false): Promise<boolean> {
        const now = Date.now();
        if (record.expiresAt.getTime() - now > IDLE_MS - REFRESH_EVERY_MS) {
            return true;
        }
        if (!parentChecked) {
            const parent = await this.connection.rawConnection
                .getRepository(Session)
                .findOne({ where: { id: record.parentSessionId }, select: { id: true, expires: true, invalidated: true } });
            if (!parent || parent.invalidated || parent.expires.getTime() <= now) {
                record.expiresAt = new Date(now);
                return false;
            }
        }
        const expiresAt = new Date(now + IDLE_MS);
        await this.connection.rawConnection.getRepository(AssistantSession).update({ id: record.id }, { expiresAt });
        record.expiresAt = expiresAt;
        return true;
    }

    /**
     * The person stopped the chat: every assistant session of it ends now, so a command or tool call the agent
     * still makes is refused. The next run (the person's next message) gets a new session.
     */
    async revokeForConversation(conversation: string): Promise<void> {
        const repository = this.connection.rawConnection.getRepository(AssistantSession);
        const records = await repository.find({ where: { conversation }, select: { id: true, sessionId: true } });
        if (!records.length) {
            return;
        }
        await repository.update({ id: In(records.map(record => record.id)) }, { expiresAt: new Date() });
        for (const record of records) {
            this.known.delete(String(record.sessionId));
        }
        await this.endSessions(records.map(record => record.sessionId));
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
    ): Promise<IssuedAssistantSession | undefined> {
        const found = await this.connection.rawConnection.getRepository(AssistantSession).findOne({
            where: {
                parentSessionId: Number(parent.id),
                conversation,
                actor,
                channelId: store.id,
                expiresAt: MoreThan(new Date()),
            },
            relations: { session: true },
            order: { expiresAt: 'DESC' },
        });
        if (!found?.session || found.session.invalidated) {
            return undefined;
        }
        // The person's sign-in was just checked, so reusing the session keeps it going.
        await this.keepGoing(found, true);
        this.known.delete(String(found.sessionId));
        return { token: found.session.token, expiresAt: found.expiresAt, store: store.code };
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

function live(record: AssistantSession): boolean {
    return record.expiresAt.getTime() > Date.now();
}
