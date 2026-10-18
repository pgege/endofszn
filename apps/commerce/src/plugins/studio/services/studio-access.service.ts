import type { Actor, Design } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Administrator, Channel, ForbiddenError, ID, Permission, RequestContext, TransactionalConnection, User, UserInputError } from '@vendure/core';
import type { AssistantRequest } from '../../assistant/api/assistant-guard.apollo-plugin';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { StudioClient } from './studio-client';

const ASSISTANT_STRATEGY = 'endofszn-assistant';

/**
 * The studio's one permission check. Owners (ManageStore) can do everything in a store's studio; staff
 * (ReadCatalog) see designs, versions, previews, checks and content, never the code. The GraphQL resolvers and
 * the builder's terminal (through the internal access route) both ask here, and a design is only ever reached
 * through the store it belongs to.
 */
@Injectable()
export class StudioAccessService {
    constructor(
        private client: StudioClient,
        private connection: TransactionalConnection,
    ) {}

    store(ctx: RequestContext): Channel {
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
        return ctx.channel;
    }

    canView(ctx: RequestContext): boolean {
        return ctx.userHasPermissions([Permission.ReadCatalog]) || this.canEdit(ctx);
    }

    canEdit(ctx: RequestContext): boolean {
        return ctx.userHasPermissions([manageStorePermission.Permission as Permission]);
    }

    assertView(ctx: RequestContext): Channel {
        const store = this.store(ctx);
        if (!this.canView(ctx)) throw new ForbiddenError();
        return store;
    }

    assertEdit(ctx: RequestContext): Channel {
        const store = this.store(ctx);
        if (!this.canEdit(ctx)) throw new ForbiddenError();
        return store;
    }

    async design(ctx: RequestContext, id: string): Promise<Design> {
        const store = this.store(ctx);
        if (!/^[0-9a-f-]{36}$/.test(id)) throw new UserInputError('There is no such design in this store');
        return this.client.design(store.code, id);
    }

    async ownerCanEdit(userId: ID, store: Channel): Promise<boolean> {
        const user = await this.connection.rawConnection.getRepository(User).findOne({ where: { id: userId }, relations: { roles: { channels: true } } });
        return !!user?.roles.some(
            role =>
                role.channels.some(channel => String(channel.id) === String(store.id)) &&
                ((role.permissions as string[]).includes(manageStorePermission.Permission) || (role.permissions as string[]).includes(Permission.SuperAdmin)),
        );
    }

    async personName(userId: ID | undefined | null): Promise<{ id: string | null; name: string }> {
        const administrator = userId
            ? await this.connection.rawConnection.getRepository(Administrator).findOne({ where: { user: { id: userId } }, select: { id: true, firstName: true, lastName: true, emailAddress: true } })
            : null;
        return { id: administrator ? String(administrator.id) : null, name: administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : 'Someone' };
    }

    async actor(ctx: RequestContext): Promise<Actor> {
        const person = await this.personName(ctx.activeUserId);
        if (ctx.session?.authenticationStrategy !== ASSISTANT_STRATEGY) return { kind: 'person', name: person.name, personId: person.id };
        const info = (ctx.req as AssistantRequest | undefined)?.endofsznAssistant;
        return {
            kind: 'builder',
            name: info?.actor === 'builder-assistant' ? 'Builder' : 'Assistant',
            personId: person.id,
            actingFor: person.name,
            chatId: info?.conversation ?? null,
            runId: info?.runId ?? null,
        };
    }
}
