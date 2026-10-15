import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Channel,
    ChannelService,
    ID,
    Permission,
    RequestContext,
    Role,
    RoleService,
    TransactionalConnection,
    User,
} from '@vendure/core';
import { PlatformContextService } from './platform-context.service';
import {
    BASE_MERCHANT_PERMISSIONS,
    BASE_MERCHANT_ROLE_CODE,
    ownerRoleCode,
    staffRoleCode,
    STORE_OWNER_PERMISSIONS,
    STORE_STAFF_PERMISSIONS,
} from '../tenant-permissions';

export interface StoreRoles {
    owner: Role;
    staff: Role;
}

@Injectable()
export class TenantRolesService {
    constructor(
        private connection: TransactionalConnection,
        private roleService: RoleService,
        private channelService: ChannelService,
        private platform: PlatformContextService,
    ) {}

    async baseMerchantRole(ctx: RequestContext): Promise<Role> {
        return (await this.findByCode(ctx, BASE_MERCHANT_ROLE_CODE)) ?? this.ensureBaseMerchantRole();
    }

    async ensureBaseMerchantRole(): Promise<Role> {
        const ctx = await this.platform.superadmin();
        const existing = await this.findByCode(ctx, BASE_MERCHANT_ROLE_CODE);
        if (existing) {
            return existing;
        }
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        return this.roleService.create(ctx, {
            code: BASE_MERCHANT_ROLE_CODE,
            description: 'Merchants: signed in, and able to create a store',
            permissions: BASE_MERCHANT_PERMISSIONS,
            channelIds: [defaultChannel.id],
        });
    }

    async syncStoreRoles(): Promise<void> {
        const ctx = await this.platform.superadmin();
        const channels = await this.connection.getRepository(ctx, Channel).find();
        for (const channel of channels) {
            if (channel.code === DEFAULT_CHANNEL_CODE) {
                continue;
            }
            const name = (channel.customFields as { storefrontName?: string | null }).storefrontName || channel.code;
            await this.alignRole(ctx, channel, ownerRoleCode(channel.code), `${name} owners`, STORE_OWNER_PERMISSIONS);
            await this.alignRole(ctx, channel, staffRoleCode(channel.code), `${name} staff`, STORE_STAFF_PERMISSIONS);
        }
    }

    async createStoreRoles(ctx: RequestContext, channel: Channel, storeName: string): Promise<StoreRoles> {
        const owner = await this.roleService.create(ctx, {
            code: ownerRoleCode(channel.code),
            description: `${storeName} owners`,
            permissions: STORE_OWNER_PERMISSIONS,
            channelIds: [channel.id],
        });
        const staff = await this.roleService.create(ctx, {
            code: staffRoleCode(channel.code),
            description: `${storeName} staff`,
            permissions: STORE_STAFF_PERMISSIONS,
            channelIds: [channel.id],
        });
        return { owner, staff };
    }

    async storeRoles(ctx: RequestContext, channel: Channel): Promise<StoreRoles> {
        const owner = await this.findByCode(ctx, ownerRoleCode(channel.code));
        const staff = await this.findByCode(ctx, staffRoleCode(channel.code));
        if (!owner || !staff) {
            throw new Error(`The store ${channel.code} has no owner and staff roles`);
        }
        return { owner, staff };
    }

    async revokeRole(ctx: RequestContext, userId: ID, role: Role): Promise<void> {
        const users = this.connection.getRepository(ctx, User);
        const user = await users.findOne({ where: { id: userId }, relations: { roles: true } });
        if (user?.roles.some(existing => existing.id === role.id)) {
            user.roles = user.roles.filter(existing => existing.id !== role.id);
            await users.save(user, { reload: false });
        }
    }

    async grantRole(ctx: RequestContext, userId: ID, role: Role): Promise<void> {
        const users = this.connection.getRepository(ctx, User);
        const user = await users.findOne({ where: { id: userId }, relations: { roles: true } });
        if (!user) {
            throw new Error(`User ${userId} does not exist`);
        }
        if (!user.roles.some(existing => existing.id === role.id)) {
            user.roles = [...user.roles, role];
            await users.save(user, { reload: false });
        }
    }

    async storesOf(ctx: RequestContext, userId: ID): Promise<Channel[]> {
        const user = await this.connection
            .getRepository(ctx, User)
            .findOne({ where: { id: userId }, relations: { roles: { channels: true } } });
        const stores = new Map<string, Channel>();
        for (const role of user?.roles ?? []) {
            for (const channel of role.channels) {
                if (channel.code !== DEFAULT_CHANNEL_CODE) {
                    stores.set(String(channel.id), channel);
                }
            }
        }
        return [...stores.values()];
    }

    async ownedStoreCount(ctx: RequestContext, userId: ID): Promise<number> {
        const user = await this.connection
            .getRepository(ctx, User)
            .findOne({ where: { id: userId }, relations: { roles: { channels: true } } });
        return (user?.roles ?? []).filter(role => role.channels.some(channel => role.code === ownerRoleCode(channel.code)))
            .length;
    }

    private async alignRole(
        ctx: RequestContext,
        channel: Channel,
        code: string,
        description: string,
        permissions: Permission[],
    ): Promise<void> {
        const role = await this.findByCode(ctx, code);
        if (!role) {
            await this.roleService.create(ctx, { code, description, permissions, channelIds: [channel.id] });
            return;
        }
        const current = new Set(role.permissions);
        const wanted = new Set([Permission.Authenticated, ...permissions]);
        if (current.size !== wanted.size || [...wanted].some(permission => !current.has(permission))) {
            await this.roleService.update(ctx, { id: role.id, permissions });
        }
    }

    private findByCode(ctx: RequestContext, code: string): Promise<Role | null> {
        return this.connection.getRepository(ctx, Role).findOne({ where: { code }, relations: { channels: true } });
    }
}
