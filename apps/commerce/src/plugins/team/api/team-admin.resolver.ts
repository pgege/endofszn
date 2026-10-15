import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { StoreMemberRole } from '../entities/store-invitation.entity';
import { StoreInvitationView, StoreMember, StoreTeam, StoreTeamService } from '../services/store-team.service';

@Resolver()
export class TeamAdminResolver {
    constructor(private team: StoreTeamService) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storeTeam(@Ctx() ctx: RequestContext): Promise<StoreTeam> {
        return this.team.team(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    inviteStoreMember(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: { emailAddress: string; role: StoreMemberRole } },
    ): Promise<StoreInvitationView> {
        return this.team.invite(ctx, args.input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    revokeStoreInvitation(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<StoreInvitationView> {
        return this.team.revokeInvitation(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    updateStoreMemberRole(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: { administratorId: ID; role: StoreMemberRole } },
    ): Promise<StoreMember> {
        return this.team.updateMemberRole(ctx, args.input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    removeStoreMember(@Ctx() ctx: RequestContext, @Args() args: { administratorId: ID }): Promise<boolean> {
        return this.team.removeMember(ctx, args.administratorId);
    }
}
