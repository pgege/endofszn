import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Administrator,
    Channel,
    EventBus,
    ID,
    idsAreEqual,
    normalizeEmailAddress,
    RequestContext,
    TransactionalConnection,
    User,
    UserInputError,
} from '@vendure/core';
import { In, IsNull, MoreThan } from 'typeorm';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { TenantRolesService } from '../../tenancy/services/tenant-roles.service';
import { StoreInvitation, StoreMemberRole } from '../entities/store-invitation.entity';
import { StoreInvitationEvent, StoreMemberEvent } from '../team.events';

const INVITATION_DAYS = 7;
const MAX_OPEN_INVITATIONS = 50;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface StoreMember {
    administratorId: ID;
    userId: ID;
    name: string;
    emailAddress: string;
    role: StoreMemberRole;
    isYou: boolean;
}

export interface StoreInvitationView {
    id: ID;
    emailAddress: string;
    role: StoreMemberRole;
    invitedBy: string;
    sentAt: Date;
    expiresAt: Date;
    expired: boolean;
    link: string;
}

export interface StoreTeam {
    members: StoreMember[];
    invitations: StoreInvitationView[];
}

export function invitationLink(): string {
    return `${(process.env.ADMIN_ORIGIN ?? 'http://admin.localhost:4200').replace(/\/+$/, '')}/dashboard/`;
}

@Injectable()
export class StoreTeamService {
    constructor(
        private connection: TransactionalConnection,
        private tenantRoles: TenantRolesService,
        private eventBus: EventBus,
    ) {}

    async team(ctx: RequestContext): Promise<StoreTeam> {
        const store = this.store(ctx);
        return { members: await this.members(ctx, store), invitations: await this.openInvitations(ctx, store) };
    }

    async invite(ctx: RequestContext, input: { emailAddress: string; role: StoreMemberRole }): Promise<StoreInvitationView> {
        const store = this.store(ctx);
        const emailAddress = normalizeEmailAddress(input.emailAddress ?? '');
        if (!EMAIL_PATTERN.test(emailAddress)) {
            throw new UserInputError('Enter a valid email address');
        }
        await this.lock(ctx, store);
        if ((await this.members(ctx, store)).some(member => normalizeEmailAddress(member.emailAddress) === emailAddress)) {
            throw new UserInputError(`${emailAddress} is already on the team`);
        }
        const invitations = this.connection.getRepository(ctx, StoreInvitation);
        let invitation = await invitations.findOne({ where: { ...open(store), emailAddress } });
        if (!invitation) {
            const live = await invitations.count({ where: { ...open(store), expiresAt: MoreThan(new Date()) } });
            if (live >= MAX_OPEN_INVITATIONS) {
                throw new UserInputError(`A store can have up to ${MAX_OPEN_INVITATIONS} open invitations`);
            }
            invitation = new StoreInvitation({ channelId: store.id, emailAddress, revokedAt: null, acceptedAt: null });
        }
        invitation.role = input.role;
        invitation.invitedById = ctx.activeUserId ?? null;
        invitation.expiresAt = new Date(Date.now() + INVITATION_DAYS * 86_400_000);
        invitation = await invitations.save(invitation);
        const [view] = await this.describe(ctx, [invitation]);
        await this.eventBus.publish(
            new StoreInvitationEvent(ctx, store, invitation, 'sent', ctx.activeUserId, {
                storeName: storeNameOf(store),
                inviterName: view.invitedBy,
                link: view.link,
            }),
        );
        return view;
    }

    async revokeInvitation(ctx: RequestContext, id: ID): Promise<StoreInvitationView> {
        const store = this.store(ctx);
        const invitations = this.connection.getRepository(ctx, StoreInvitation);
        const invitation = await invitations.findOne({ where: { ...open(store), id } });
        if (!invitation) {
            throw new UserInputError('That invitation is not open');
        }
        invitation.revokedAt = new Date();
        await invitations.save(invitation);
        const [view] = await this.describe(ctx, [invitation]);
        await this.eventBus.publish(
            new StoreInvitationEvent(ctx, store, invitation, 'revoked', ctx.activeUserId, {
                storeName: storeNameOf(store),
                inviterName: view.invitedBy,
                link: view.link,
            }),
        );
        return view;
    }

    async updateMemberRole(ctx: RequestContext, input: { administratorId: ID; role: StoreMemberRole }): Promise<StoreMember> {
        const store = this.store(ctx);
        await this.lock(ctx, store);
        const members = await this.members(ctx, store);
        const member = this.memberOf(members, input.administratorId);
        if (member.role === input.role) {
            return member;
        }
        this.keepAnOwner(members, member);
        const roles = await this.tenantRoles.storeRoles(ctx, store);
        await this.tenantRoles.revokeRole(ctx, member.userId, member.role === 'OWNER' ? roles.owner : roles.staff);
        await this.tenantRoles.grantRole(ctx, member.userId, input.role === 'OWNER' ? roles.owner : roles.staff);
        await this.eventBus.publish(
            new StoreMemberEvent(ctx, store, 'role-changed', ctx.activeUserId, member.userId, { before: member.role, after: input.role }),
        );
        return { ...member, role: input.role };
    }

    async removeMember(ctx: RequestContext, administratorId: ID): Promise<boolean> {
        const store = this.store(ctx);
        await this.lock(ctx, store);
        const members = await this.members(ctx, store);
        const member = this.memberOf(members, administratorId);
        this.keepAnOwner(members, member);
        const roles = await this.tenantRoles.storeRoles(ctx, store);
        await this.tenantRoles.revokeRole(ctx, member.userId, roles.owner);
        await this.tenantRoles.revokeRole(ctx, member.userId, roles.staff);
        await this.eventBus.publish(
            new StoreMemberEvent(ctx, store, 'removed', ctx.activeUserId, member.userId, { before: member.role, after: null }),
        );
        return true;
    }

    async acceptInvitations(ctx: RequestContext, userId: ID, emailAddress: string): Promise<void> {
        const invitations = this.connection.getRepository(ctx, StoreInvitation);
        const pending = await invitations.find({
            where: {
                emailAddress: normalizeEmailAddress(emailAddress),
                acceptedAt: IsNull(),
                revokedAt: IsNull(),
                expiresAt: MoreThan(new Date()),
            },
            relations: { channel: true },
        });
        for (const invitation of pending) {
            const store = invitation.channel;
            const roles = await this.tenantRoles.storeRoles(ctx, store);
            const user = await this.connection.getRepository(ctx, User).findOne({ where: { id: userId }, relations: { roles: true } });
            const held = (role: { id: ID }) => !!user?.roles.some(existing => idsAreEqual(existing.id, role.id));
            const before: StoreMemberRole | null = held(roles.owner) ? 'OWNER' : held(roles.staff) ? 'STAFF' : null;
            const after: StoreMemberRole = before === 'OWNER' ? 'OWNER' : invitation.role;
            if (after !== before) {
                if (before === 'STAFF') {
                    await this.tenantRoles.revokeRole(ctx, userId, roles.staff);
                }
                await this.tenantRoles.grantRole(ctx, userId, after === 'OWNER' ? roles.owner : roles.staff);
            }
            invitation.acceptedAt = new Date();
            invitation.acceptedById = userId;
            await invitations.save(invitation);
            await this.eventBus.publish(
                new StoreInvitationEvent(ctx, store, invitation, 'accepted', userId, {
                    storeName: storeNameOf(store),
                    inviterName: '',
                    link: invitationLink(),
                }),
            );
            if (after !== before) {
                await this.eventBus.publish(
                    new StoreMemberEvent(ctx, store, before ? 'role-changed' : 'joined', userId, userId, { before, after }),
                );
            }
        }
    }

    private store(ctx: RequestContext): Channel {
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Select a store first');
        }
        return ctx.channel;
    }

    private async lock(ctx: RequestContext, store: Channel): Promise<void> {
        await this.connection
            .getRepository(ctx, Channel)
            .createQueryBuilder('channel')
            .setLock('pessimistic_write')
            .where('channel.id = :id', { id: store.id })
            .getOne();
    }

    private memberOf(members: StoreMember[], administratorId: ID): StoreMember {
        const member = members.find(candidate => idsAreEqual(candidate.administratorId, administratorId));
        if (!member) {
            throw new UserInputError('That person is not on the team');
        }
        return member;
    }

    private keepAnOwner(members: StoreMember[], leaving: StoreMember): void {
        if (leaving.role === 'OWNER' && members.filter(member => member.role === 'OWNER').length === 1) {
            throw new UserInputError('A store needs at least one owner');
        }
    }

    private async members(ctx: RequestContext, store: Channel): Promise<StoreMember[]> {
        const { owner, staff } = await this.tenantRoles.storeRoles(ctx, store);
        const administrators = await this.connection
            .getRepository(ctx, Administrator)
            .createQueryBuilder('administrator')
            .innerJoinAndSelect('administrator.user', 'user')
            .innerJoinAndSelect('user.roles', 'role', 'role.id IN (:...roleIds)', { roleIds: [owner.id, staff.id] })
            .where('administrator.deletedAt IS NULL')
            .andWhere('user.deletedAt IS NULL')
            .orderBy('administrator.firstName', 'ASC')
            .addOrderBy('administrator.lastName', 'ASC')
            .getMany();
        return administrators.map(administrator => ({
            administratorId: administrator.id,
            userId: administrator.user.id,
            name: `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress,
            emailAddress: administrator.emailAddress,
            role: administrator.user.roles.some(role => idsAreEqual(role.id, owner.id)) ? 'OWNER' : 'STAFF',
            isYou: idsAreEqual(administrator.user.id, ctx.activeUserId ?? -1),
        }));
    }

    private async openInvitations(ctx: RequestContext, store: Channel): Promise<StoreInvitationView[]> {
        const invitations = await this.connection
            .getRepository(ctx, StoreInvitation)
            .find({ where: open(store), order: { updatedAt: 'DESC' } });
        return this.describe(ctx, invitations);
    }

    private async describe(ctx: RequestContext, invitations: StoreInvitation[]): Promise<StoreInvitationView[]> {
        const inviterIds = [...new Set(invitations.map(invitation => invitation.invitedById).filter(id => id != null))] as ID[];
        const inviters = inviterIds.length
            ? await this.connection
                  .getRepository(ctx, Administrator)
                  .find({ where: { user: { id: In(inviterIds) } }, relations: { user: true } })
            : [];
        const nameOf = (userId: ID | null) => {
            const inviter = inviters.find(administrator => userId != null && idsAreEqual(administrator.user.id, userId));
            return inviter ? `${inviter.firstName} ${inviter.lastName}`.trim() || inviter.emailAddress : 'A store owner';
        };
        const now = Date.now();
        return invitations.map(invitation => ({
            id: invitation.id,
            emailAddress: invitation.emailAddress,
            role: invitation.role,
            invitedBy: nameOf(invitation.invitedById),
            sentAt: invitation.updatedAt,
            expiresAt: invitation.expiresAt,
            expired: invitation.expiresAt.getTime() <= now,
            link: invitationLink(),
        }));
    }
}

function open(store: Channel) {
    return { channelId: store.id, acceptedAt: IsNull(), revokedAt: IsNull() };
}
