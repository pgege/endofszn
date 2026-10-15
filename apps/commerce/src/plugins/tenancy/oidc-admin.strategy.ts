import { externalSubject, OidcIdentity, OidcVerifier, oidcConfigFromEnv } from '@endofszn/service-kit';
import {
    Administrator,
    AuthenticationStrategy,
    ExternalAuthenticationService,
    Injector,
    Logger,
    RequestContext,
    RoleService,
    TransactionalConnection,
    User,
} from '@vendure/core';
import { DocumentNode } from 'graphql';
import { StoreTeamService } from '../team/services/store-team.service';
import { linkExternalIdentity, OIDC_STRATEGY_NAME, oidcAuthInput, OidcAuthData, verifyOidcToken } from './oidc-identity';
import { TenantRolesService } from './services/tenant-roles.service';

export class OidcAdminAuthenticationStrategy implements AuthenticationStrategy<OidcAuthData> {
    readonly name = OIDC_STRATEGY_NAME;
    private readonly platformAdminGroup = process.env.OIDC_PLATFORM_ADMIN_GROUP || 'platform-admins';
    private verifier!: OidcVerifier;
    private connection!: TransactionalConnection;
    private externalAuth!: ExternalAuthenticationService;
    private roleService!: RoleService;
    private tenantRoles!: TenantRolesService;
    private team!: StoreTeamService;

    init(injector: Injector) {
        this.verifier = new OidcVerifier(oidcConfigFromEnv('MERCHANT'));
        this.connection = injector.get(TransactionalConnection);
        this.externalAuth = injector.get(ExternalAuthenticationService);
        this.roleService = injector.get(RoleService);
        this.tenantRoles = injector.get(TenantRolesService);
        this.team = injector.get(StoreTeamService);
    }

    defineInputType(): DocumentNode {
        return oidcAuthInput;
    }

    async authenticate(ctx: RequestContext, data: OidcAuthData): Promise<User | false | string> {
        const identity = await verifyOidcToken(this.verifier, data.idToken);
        if (typeof identity === 'string') {
            return identity;
        }
        const externalId = externalSubject(identity);
        const isPlatformAdmin = identity.groups.includes(this.platformAdminGroup);
        let user =
            (await this.externalAuth.findAdministratorUser(ctx, this.name, externalId)) ??
            (await this.relinkByEmail(ctx, identity, externalId));
        if (!user) {
            user = await this.externalAuth.createAdministratorAndUser(ctx, {
                strategy: this.name,
                externalIdentifier: externalId,
                identifier: identity.email,
                emailAddress: identity.email,
                firstName: identity.givenName,
                lastName: identity.familyName,
                roles: [
                    isPlatformAdmin
                        ? await this.roleService.getSuperAdminRole(ctx)
                        : await this.tenantRoles.baseMerchantRole(ctx),
                ],
            });
        } else if (!isPlatformAdmin) {
            await this.tenantRoles.grantRole(ctx, user.id, await this.tenantRoles.baseMerchantRole(ctx));
        }
        await this.team.acceptInvitations(ctx, user.id, identity.email);
        await this.syncPlatformAdmin(ctx, user, isPlatformAdmin);
        return user;
    }

    private async relinkByEmail(ctx: RequestContext, identity: OidcIdentity, externalId: string): Promise<User | undefined> {
        const administrator = await this.connection
            .getRepository(ctx, Administrator)
            .createQueryBuilder('administrator')
            .innerJoinAndSelect('administrator.user', 'user')
            .leftJoinAndSelect('user.authenticationMethods', 'method')
            .where('LOWER(administrator.emailAddress) = :email', { email: identity.email })
            .andWhere('administrator.deletedAt IS NULL')
            .andWhere('user.deletedAt IS NULL')
            .getOne();
        if (!administrator) {
            return undefined;
        }
        await linkExternalIdentity(ctx, this.connection, administrator.user, externalId);
        Logger.info(`Linked a new sign-in to administrator ${administrator.id}`, 'OidcAuth');
        return administrator.user;
    }

    private async syncPlatformAdmin(ctx: RequestContext, user: User, isPlatformAdmin: boolean): Promise<void> {
        const users = this.connection.getRepository(ctx, User);
        const superAdminRole = await this.roleService.getSuperAdminRole(ctx);
        const current = await users.findOne({ where: { id: user.id }, relations: { roles: true } });
        if (!current) {
            return;
        }
        const hasRole = current.roles.some(role => role.id === superAdminRole.id);
        if (hasRole !== isPlatformAdmin) {
            current.roles = isPlatformAdmin
                ? [...current.roles, superAdminRole]
                : current.roles.filter(role => role.id !== superAdminRole.id);
            await users.save(current, { reload: false });
            Logger.info(
                `${isPlatformAdmin ? 'Granted' : 'Removed'} platform admin access for user ${user.id}`,
                'OidcAuth',
            );
        }
        const refreshed = await users.findOne({ where: { id: user.id }, relations: { roles: { channels: true } } });
        user.roles = refreshed?.roles ?? [];
    }
}
