import { OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, PluginCommonModule, VendurePlugin } from '@vendure/core';
import { TenantSessionsService } from '../tenancy/services/tenant-sessions.service';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { teamAdminApiExtensions } from './api/api-extensions';
import { TeamAdminResolver } from './api/team-admin.resolver';
import { StoreInvitation } from './entities/store-invitation.entity';
import { StoreTeamService } from './services/store-team.service';
import { StoreMemberEvent } from './team.events';

@VendurePlugin({
    imports: [PluginCommonModule, TenancyPlugin],
    entities: [StoreInvitation],
    providers: [StoreTeamService],
    exports: [StoreTeamService],
    adminApiExtensions: { schema: teamAdminApiExtensions, resolvers: [TeamAdminResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class TeamPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private sessions: TenantSessionsService,
    ) {}

    onApplicationBootstrap() {
        this.eventBus.ofType(StoreMemberEvent).subscribe(event => {
            this.sessions
                .refreshUser(event.ctx, event.memberUserId)
                .catch(error => Logger.error(`Refreshing the sessions of user ${String(event.memberUserId)} failed: ${String(error)}`, 'TeamPlugin'));
        });
    }
}
