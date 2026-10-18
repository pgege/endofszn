import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Administrator,
    Channel,
    ChannelService,
    dummyPaymentHandler,
    EventBus,
    ID,
    idsAreEqual,
    Logger,
    PaymentMethod,
    PaymentMethodService,
    ProductService,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import type Stripe from 'stripe';
import { Not } from 'typeorm';
import { StoreDomain } from '../../stores/entities/store-domain.entity';
import { addressOf, storefrontUrlFor } from '../../stores/services/store-domain.service';
import { checkoutOrigin } from '../../checkout/services/checkout-handoff.service';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { PlatformContextService } from '../../tenancy/services/platform-context.service';
import { CapabilityStatus, StorePaymentAccount } from '../entities/store-payment-account.entity';
import { cardPaymentMethod, STRIPE_CARD_HANDLER } from '../payment-codes';
import { FeeTerms, StorePaymentsEvent } from '../payments.events';
import { PlatformFeeService } from './platform-fee.service';
import { StripeService, stripeMessage } from './stripe.service';

export type StorePaymentsStatus = 'NOT_STARTED' | 'IN_REVIEW' | 'ACTION_NEEDED' | 'LIVE' | 'REJECTED';

export interface StorePaymentsView {
    configured: boolean;
    status: StorePaymentsStatus;
    canTakeCards: boolean;
    canReceivePayouts: boolean;
    requirementsDue: number;
    platformFee: FeeTerms;
    publishableKey: string | null;
}

export interface StripeAccountSession {
    clientSecret: string;
    expiresAt: Date;
}

export type StoreBusinessType = 'INDIVIDUAL' | 'COMPANY';

const IS_DEV = process.env.APP_ENV !== 'prod';
const SYNC_AFTER_MS = 60_000;
const COUNTRY_BY_CURRENCY: Record<string, string> = { USD: 'US', CAD: 'CA', GBP: 'GB', AUD: 'AU' };
const DUE = new Set(['currently_due', 'past_due']);
export const BANK_ACCOUNT_REQUIREMENT = 'external_account';

export interface CheckoutPaymentView {
    publishableKey: string | null;
    stripeAccountId: string | null;
    canTakeCards: boolean;
    paymentMethodTypes: string[];
}

export function paymentMethodTypesOf(account: Pick<StorePaymentAccount, 'linkPayments'> | null): string[] {
    return account?.linkPayments === 'active' ? ['card', 'link'] : ['card'];
}

export function paymentsStatus(account: StorePaymentAccount | null): StorePaymentsStatus {
    if (!account) {
        return 'NOT_STARTED';
    }
    if (account.cardPayments === 'rejected' || account.payouts === 'rejected') {
        return 'REJECTED';
    }
    if (account.cardPayments === 'active' && account.requirementsDue === 0) {
        return 'LIVE';
    }
    if (account.requirementsDue > 0 || account.cardPayments === 'restricted' || account.cardPayments === 'unsupported') {
        return 'ACTION_NEEDED';
    }
    return 'IN_REVIEW';
}

function statementDescriptorOf(name: string): string | undefined {
    const text = name.normalize('NFKD').replace(/[^A-Za-z0-9 .,&-]/g, '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 22).trim();
    return text.length >= 5 && /[A-Z]/.test(text) ? text : undefined;
}

function isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string; driverError?: { code?: string } })?.driverError?.code ?? (error as { code?: string })?.code;
    return code === '23505';
}

const registeredDomains = new Set<string>();

@Injectable()
export class StorePaymentsService {
    constructor(
        private connection: TransactionalConnection,
        private stripe: StripeService,
        private fees: PlatformFeeService,
        private platform: PlatformContextService,
        private channelService: ChannelService,
        private paymentMethodService: PaymentMethodService,
        private productService: ProductService,
        private eventBus: EventBus,
    ) {}

    async view(ctx: RequestContext, options: { refresh?: boolean } = {}): Promise<StorePaymentsView> {
        const channel = this.storeChannel(ctx);
        let account = await this.accountFor(ctx, channel.id);
        const stale = !account?.syncedAt || Date.now() - account.syncedAt.getTime() > SYNC_AFTER_MS;
        if (account && this.stripe.configured() && (options.refresh || stale)) {
            account =
                (await this.sync(account.stripeAccountId).catch(error => {
                    Logger.warn(`Refreshing the Stripe account of ${channel.code} failed: ${stripeMessage(error)}`, 'Payments');
                    return null;
                })) ?? account;
        }
        return {
            configured: this.stripe.configured(),
            status: paymentsStatus(account),
            canTakeCards: this.stripe.configured() && account?.cardPayments === 'active',
            canReceivePayouts: account?.payouts === 'active',
            requirementsDue: account?.requirementsDue ?? 0,
            platformFee: await this.fees.forStore(ctx, channel.id),
            publishableKey: this.stripe.publishableKey(),
        };
    }

    async start(ctx: RequestContext, businessType: StoreBusinessType): Promise<StorePaymentsView> {
        const channel = this.storeChannel(ctx);
        if (await this.accountFor(ctx, channel.id)) {
            return this.view(ctx);
        }
        const api = this.stripe.api();
        const owner = ctx.activeUserId
            ? await this.connection.getRepository(ctx, Administrator).findOne({ where: { user: { id: ctx.activeUserId } } })
            : null;
        const person = {
            ...(owner?.firstName ? { given_name: owner.firstName } : {}),
            ...(owner?.lastName ? { surname: owner.lastName } : {}),
            ...(owner?.emailAddress ? { email: owner.emailAddress } : {}),
        };
        const individual = businessType === 'INDIVIDUAL';
        const { country, state } = await this.homeOf(ctx, channel);
        const address = country && state ? { country, state } : undefined;
        const name = storeNameOf(channel);
        const domain = await this.connection.getRepository(ctx, StoreDomain).findOne({ where: { channelId: channel.id, primary: true } });
        const website = domain ? storefrontUrlFor(addressOf(domain.hostname)) : '';
        const descriptor = statementDescriptorOf(name);
        const products = await this.productService.findAll(ctx, { take: 5, filter: { enabled: { eq: true } } });
        const description = products.items.map(product => product.name).filter(Boolean).join(', ');
        let remote: Stripe.V2.Core.Account;
        try {
            remote = await api.v2.core.accounts.create(
                {
                    display_name: name,
                    ...(owner?.emailAddress ? { contact_email: owner.emailAddress } : {}),
                    dashboard: 'none',
                    identity: {
                        ...(country ? { country } : {}),
                        entity_type: individual ? 'individual' : 'company',
                        ...(individual ? { individual: { ...person, ...(address ? { address } : {}) } } : {}),
                        ...(!individual && address ? { business_details: { address } } : {}),
                    },
                    defaults: {
                        currency: channel.defaultCurrencyCode.toLowerCase(),
                        responsibilities: { losses_collector: 'stripe', fees_collector: 'stripe' },
                        profile: {
                            doing_business_as: name,
                            ...(website.startsWith('https://') ? { business_url: website } : {}),
                            ...(description ? { product_description: description } : {}),
                        },
                    },
                    configuration: {
                        merchant: {
                            capabilities: { card_payments: { requested: true }, link_payments: { requested: true } },
                            ...(descriptor ? { statement_descriptor: { descriptor } } : {}),
                        },
                    },
                    metadata: { channel_id: String(channel.id), store_code: channel.code },
                    include: ['configuration.merchant', 'requirements'],
                },
                { idempotencyKey: `connect-account:${String(channel.id)}:${businessType}` },
            );
        } catch (error) {
            throw new UserInputError(stripeMessage(error));
        }
        if (!individual && Object.keys(person).length) {
            await api.v2.core.accounts.persons
                .create(remote.id, { ...person, relationship: { representative: true } }, { idempotencyKey: `connect-representative:${remote.id}` })
                .catch(error => Logger.warn(`Prefilling the representative of ${channel.code} failed: ${stripeMessage(error)}`, 'Payments'));
        }
        try {
            await this.connection
                .getRepository(ctx, StorePaymentAccount)
                .save(new StorePaymentAccount({ channelId: channel.id, stripeAccountId: remote.id, ...this.capabilitiesOf(remote), syncedAt: new Date() }));
        } catch (error) {
            if (!isUniqueViolation(error)) {
                throw error;
            }
        }
        await this.registerWalletDomain(ctx, channel.id);
        await this.eventBus.publish(new StorePaymentsEvent(ctx, channel, 'started', ctx.activeUserId));
        return this.view(ctx);
    }

    async checkoutPayment(ctx: RequestContext): Promise<CheckoutPaymentView> {
        const configured = this.stripe.configured();
        const account = configured ? await this.accountFor(ctx, ctx.channelId) : null;
        return {
            publishableKey: configured ? this.stripe.publishableKey() : null,
            stripeAccountId: account?.stripeAccountId ?? null,
            canTakeCards: configured && account?.cardPayments === 'active',
            paymentMethodTypes: paymentMethodTypesOf(account),
        };
    }

    async registerWalletDomain(ctx: RequestContext, channelId: ID): Promise<void> {
        if (!this.stripe.configured()) {
            return;
        }
        const repository = this.connection.getRepository(ctx, StorePaymentAccount);
        const account = await repository.findOne({ where: { channelId } });
        const domain = await this.connection.getRepository(ctx, StoreDomain).findOne({ where: { channelId, primary: true } });
        const url = domain ? storefrontUrlFor(addressOf(domain.hostname)) : '';
        if (!account || !url.startsWith('https://')) {
            return;
        }
        await this.registerDomain(account.stripeAccountId, new URL(checkoutOrigin()));
        const hostname = new URL(url).hostname;
        if (account.walletDomain === hostname) {
            return;
        }
        if (await this.registerDomain(account.stripeAccountId, new URL(url))) await repository.update({ id: account.id }, { walletDomain: hostname });
    }

    private async registerDomain(stripeAccount: string, url: URL): Promise<boolean> {
        const key = `${stripeAccount}:${url.hostname}`;
        if (url.protocol !== 'https:') return false;
        if (registeredDomains.has(key)) return true;
        try {
            await this.stripe.api().paymentMethodDomains.create({ domain_name: url.hostname, enabled: true }, { stripeAccount });
        } catch (error) {
            if (!/already/i.test(stripeMessage(error))) {
                Logger.warn(`Registering ${url.hostname} for wallets on ${stripeAccount} failed: ${stripeMessage(error)}`, 'Payments');
                return false;
            }
        }
        registeredDomains.add(key);
        return true;
    }

    async alignWallets(): Promise<void> {
        if (!this.stripe.configured()) {
            return;
        }
        const ctx = await this.platform.superadmin();
        const accounts = await this.connection.getRepository(ctx, StorePaymentAccount).find();
        for (const account of accounts) {
            try {
                if (account.linkPayments == null) {
                    const remote = await this.stripe.api().v2.core.accounts.update(account.stripeAccountId, {
                        configuration: { merchant: { capabilities: { link_payments: { requested: true } } } },
                        include: ['configuration.merchant', 'requirements'],
                    });
                    await this.connection.getRepository(ctx, StorePaymentAccount).update({ id: account.id }, this.capabilitiesOf(remote));
                }
                await this.registerWalletDomain(ctx, account.channelId);
            } catch (error) {
                Logger.warn(`Aligning wallets for ${account.stripeAccountId} failed: ${stripeMessage(error)}`, 'Payments');
            }
        }
    }

    async accountSession(ctx: RequestContext): Promise<StripeAccountSession> {
        const channel = this.storeChannel(ctx);
        const account = await this.accountFor(ctx, channel.id);
        if (!account) {
            throw new UserInputError('Set up payments first');
        }
        const payoutFeatures = { instant_payouts: false, standard_payouts: true, edit_payout_schedule: true, external_account_collection: true };
        try {
            const session = await this.stripe.api().accountSessions.create({
                account: account.stripeAccountId,
                components: {
                    account_onboarding: { enabled: true },
                    account_management: { enabled: true, features: { external_account_collection: true } },
                    notification_banner: { enabled: true },
                    documents: { enabled: true },
                    balances: { enabled: true, features: payoutFeatures },
                    payouts: { enabled: true, features: payoutFeatures },
                    payments: { enabled: true, features: { refund_management: false, dispute_management: true, capture_payments: false } },
                },
            });
            return { clientSecret: session.client_secret, expiresAt: new Date(session.expires_at * 1000) };
        } catch (error) {
            throw new UserInputError(stripeMessage(error));
        }
    }

    async accountFor(ctx: RequestContext, channelId: ID): Promise<StorePaymentAccount | null> {
        return this.connection.getRepository(ctx, StorePaymentAccount).findOne({ where: { channelId } });
    }

    async canTakeCards(ctx: RequestContext): Promise<boolean> {
        return (await this.accountFor(ctx, ctx.channelId))?.cardPayments === 'active';
    }

    async sync(stripeAccountId: string): Promise<StorePaymentAccount | null> {
        const ctx = await this.platform.superadmin();
        const repo = this.connection.getRepository(ctx, StorePaymentAccount);
        const account = await repo.findOne({ where: { stripeAccountId } });
        if (!account) {
            return null;
        }
        const remote = await this.stripe.api().v2.core.accounts.retrieve(stripeAccountId, { include: ['configuration.merchant', 'requirements'] });
        const before = paymentsStatus(account);
        Object.assign(account, this.capabilitiesOf(remote), { syncedAt: new Date() });
        const saved = await repo.save(account);
        const after = paymentsStatus(saved);
        if (after !== before && (after === 'LIVE' || after === 'ACTION_NEEDED' || after === 'REJECTED')) {
            const channel = await this.connection.getRepository(ctx, Channel).findOne({ where: { id: account.channelId } });
            if (channel) {
                const type = after === 'LIVE' ? 'live' : after === 'REJECTED' ? 'rejected' : 'action-needed';
                await this.eventBus.publish(new StorePaymentsEvent(ctx.copy(channel), channel, type, undefined));
            }
        }
        return saved;
    }

    async alignPaymentMethods(): Promise<void> {
        const ctx = await this.platform.superadmin();
        await this.connection.withTransaction(ctx, async tx => {
            const channels = await this.connection.getRepository(tx, Channel).find({ where: { code: Not(DEFAULT_CHANNEL_CODE) } });
            const methods = await this.connection.getRepository(tx, PaymentMethod).find({ relations: { channels: true } });
            for (const channel of channels) {
                const own = methods.filter(method => method.channels.some(c => idsAreEqual(c.id, channel.id)));
                if (!own.some(method => method.handler.code === STRIPE_CARD_HANDLER)) {
                    const created = await this.paymentMethodService.create(tx, cardPaymentMethod(channel.code));
                    await this.channelService.assignToChannels(tx, PaymentMethod, created.id, [channel.id]);
                }
                if (!IS_DEV) {
                    for (const method of own.filter(m => m.handler.code === dummyPaymentHandler.code && m.enabled)) {
                        await this.paymentMethodService.update(tx, { id: method.id, enabled: false });
                    }
                }
            }
        });
    }

    private capabilitiesOf(account: Stripe.V2.Core.Account): Pick<StorePaymentAccount, 'cardPayments' | 'payouts' | 'requirementsDue' | 'linkPayments'> {
        const capabilities = account.configuration?.merchant?.capabilities;
        const due = (account.requirements?.entries ?? []).filter(
            entry => DUE.has(entry.minimum_deadline?.status ?? '') && entry.description !== BANK_ACCOUNT_REQUIREMENT,
        ).length;
        return {
            cardPayments: (capabilities?.card_payments?.status ?? 'pending') as CapabilityStatus,
            payouts: (capabilities?.stripe_balance?.payouts?.status ?? 'pending') as CapabilityStatus,
            requirementsDue: due,
            linkPayments: (capabilities?.link_payments?.status ?? null) as CapabilityStatus | null,
        };
    }

    private async homeOf(ctx: RequestContext, channel: Channel): Promise<{ country?: string; state?: string }> {
        const withZone = await this.connection
            .getRepository(ctx, Channel)
            .findOne({ where: { id: channel.id }, relations: { defaultShippingZone: { members: { parent: true } } } });
        const members = withZone?.defaultShippingZone?.members ?? [];
        const region = members.length === 1 ? members[0] : undefined;
        if (region?.type === 'country') {
            return { country: region.code };
        }
        if (region?.parent) {
            return { country: region.parent.code, state: region.code.replace(`${region.parent.code}-`, '') };
        }
        return { country: COUNTRY_BY_CURRENCY[channel.defaultCurrencyCode] };
    }

    private storeChannel(ctx: RequestContext): Channel {
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Select a store first');
        }
        return ctx.channel;
    }
}
