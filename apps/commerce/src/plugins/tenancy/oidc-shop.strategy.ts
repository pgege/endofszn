import { externalSubject, OidcIdentity, OidcVerifier, oidcConfigFromEnv } from '@endofszn/service-kit';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import {
    AuthenticationStrategy,
    ChannelService,
    Customer,
    CustomerEvent,
    EventBus,
    ExternalAuthenticationService,
    HistoryService,
    idsAreEqual,
    Injector,
    RequestContext,
    RoleService,
    TransactionalConnection,
    User,
} from '@vendure/core';
import { DocumentNode } from 'graphql';
import {
    linkExternalIdentity,
    OIDC_STRATEGY_NAME,
    oidcAuthInput,
    OidcAuthData,
    verifyOidcToken,
} from './oidc-identity';
import { isMerchantChannel, tenantIdentifier } from './tenant-identity';

export class OidcShopAuthenticationStrategy implements AuthenticationStrategy<OidcAuthData> {
    readonly name = OIDC_STRATEGY_NAME;
    private verifier!: OidcVerifier;
    private connection!: TransactionalConnection;
    private externalAuth!: ExternalAuthenticationService;
    private roleService!: RoleService;
    private channelService!: ChannelService;
    private historyService!: HistoryService;
    private eventBus!: EventBus;

    init(injector: Injector) {
        this.verifier = new OidcVerifier(oidcConfigFromEnv('SHOPPER'));
        this.connection = injector.get(TransactionalConnection);
        this.externalAuth = injector.get(ExternalAuthenticationService);
        this.roleService = injector.get(RoleService);
        this.channelService = injector.get(ChannelService);
        this.historyService = injector.get(HistoryService);
        this.eventBus = injector.get(EventBus);
    }

    defineInputType(): DocumentNode {
        return oidcAuthInput;
    }

    async authenticate(ctx: RequestContext, data: OidcAuthData): Promise<User | false | string> {
        if (!isMerchantChannel(ctx)) {
            return false;
        }
        const identity = await verifyOidcToken(this.verifier, data.idToken);
        if (typeof identity === 'string') {
            return identity;
        }
        const store = ctx.channel.code;
        const externalId = `${store}:${externalSubject(identity)}`;
        const linked = await this.externalAuth.findCustomerUser(ctx, this.name, externalId, true);
        if (linked) {
            return linked;
        }
        const identifier = tenantIdentifier(store, identity.email);
        const existing = await this.connection
            .getRepository(ctx, User)
            .findOne({ where: { identifier }, relations: { authenticationMethods: true } });
        if (existing) {
            return (await this.belongsToStore(ctx, existing)) ? this.relink(ctx, existing, externalId) : false;
        }
        return this.createCustomer(ctx, identity, identifier, externalId);
    }

    private async belongsToStore(ctx: RequestContext, user: User): Promise<boolean> {
        const customer = await this.connection
            .getRepository(ctx, Customer)
            .findOne({ where: { user: { id: user.id } }, relations: { channels: true } });
        return !!customer?.channels.some(channel => idsAreEqual(channel.id, ctx.channelId));
    }

    private async relink(ctx: RequestContext, user: User, externalId: string): Promise<User> {
        await linkExternalIdentity(ctx, this.connection, user, externalId);
        return user;
    }

    private async createCustomer(
        ctx: RequestContext,
        identity: OidcIdentity,
        identifier: string,
        externalId: string,
    ): Promise<User> {
        const user = await this.connection.getRepository(ctx, User).save(
            new User({
                identifier,
                verified: true,
                roles: [await this.roleService.getCustomerRole(ctx)],
                authenticationMethods: [],
            }),
        );
        await linkExternalIdentity(ctx, this.connection, user, externalId);
        const profile = {
            emailAddress: identity.email,
            firstName: identity.givenName,
            lastName: identity.familyName,
            phoneNumber: '',
        };
        const customer = new Customer({ ...profile, title: '', user });
        await this.channelService.assignToCurrentChannel(customer, ctx);
        const saved = await this.connection.getRepository(ctx, Customer).save(customer);
        await this.historyService.createHistoryEntryForCustomer({
            ctx,
            customerId: saved.id,
            type: HistoryEntryType.CUSTOMER_REGISTERED,
            data: { strategy: this.name },
        });
        await this.eventBus.publish(new CustomerEvent(ctx, saved, 'created', profile));
        return user;
    }
}
