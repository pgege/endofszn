import { Injectable } from '@nestjs/common';
import { normalizeString } from '@vendure/common/lib/normalize-string';
import {
    Administrator,
    Channel,
    ChannelService,
    CurrencyCode,
    defaultShippingCalculator,
    defaultShippingEligibilityChecker,
    dummyPaymentHandler,
    EventBus,
    ExternalAuthenticationService,
    ForbiddenError,
    ID,
    isGraphQlErrorResult,
    LanguageCode,
    normalizeEmailAddress,
    PaymentMethod,
    PaymentMethodService,
    RequestContext,
    Role,
    SellerService,
    ShippingMethod,
    ShippingMethodService,
    StockLocation,
    StockLocationService,
    TransactionalConnection,
    User,
    UserInputError,
} from '@vendure/core';
import { randomBytes } from 'node:crypto';
import { In } from 'typeorm';
import { cardPaymentMethod } from '../../payments/payment-codes';
import { shipmentHandler } from '../../shipments/shipment-handler';
import { OIDC_STRATEGY_NAME } from '../../tenancy/oidc-identity';
import { PlatformContextService } from '../../tenancy/services/platform-context.service';
import { TenantRolesService } from '../../tenancy/services/tenant-roles.service';
import { ownerRoleCode, staffRoleCode } from '../../tenancy/tenant-permissions';
import { StoreEvent } from '../store.events';
import { addressProblem, StoreDomainService, storefrontUrlFor } from './store-domain.service';
import { validStoreName } from './store-profile.service';
import { StoreTaxService } from './store-tax.service';
import { IS_DEV } from '../../../environment';

export interface CreateStoreInput {
    name: string;
    locale?: string | null;
}

export interface CreatedStore {
    id: ID;
    code: string;
    token: string;
    name: string;
    storefrontUrl: string;
}

export interface StoreAdministrator {
    emailAddress: string;
    firstName: string;
    lastName: string;
    externalIdentifier?: string;
}

export interface SeedStoreInput {
    storeName: string;
    code?: string;
    currencyCode?: CurrencyCode;
    country?: string;
    admin: StoreAdministrator;
}

interface ProvisionInput {
    name: string;
    ownerUserId: ID;
    locale?: string;
    code?: string;
    currencyCode?: CurrencyCode;
    country?: string;
}

const SHIPPING_METHODS = [
    { name: 'Standard Shipping', price: 800 },
    { name: 'Express Shipping', price: 1800 },
];

function paymentMethodsFor(code: string) {
    const testCard = {
        code: `${code}-${normalizeString('Card (test)', '-')}`,
        enabled: true,
        handler: { code: dummyPaymentHandler.code, arguments: [{ name: 'automaticSettle', value: 'true' }] },
        translations: [{ languageCode: LanguageCode.en, name: 'Card (test)', description: '' }],
    };
    return [cardPaymentMethod(code), ...(IS_DEV ? [testCard] : [])];
}

const CURRENCIES: Record<string, CurrencyCode> = {
    US: CurrencyCode.USD,
    CA: CurrencyCode.CAD,
    GB: CurrencyCode.GBP,
    AU: CurrencyCode.AUD,
};
const EURO_REGIONS = new Set('AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' '));
const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const CODE_ATTEMPTS = 3;

export function maxStoresPerAccount(): number {
    const value = Number(process.env.MAX_STORES_PER_ACCOUNT);
    return Number.isInteger(value) && value > 0 ? value : 10;
}

export function storeSetupForLocale(locale?: string): { currencyCode: CurrencyCode; country: string } {
    let region: string | undefined;
    try {
        region = locale ? new Intl.Locale(locale).maximize().region : undefined;
    } catch {
        region = undefined;
    }
    if (region && CURRENCIES[region]) {
        return { currencyCode: CURRENCIES[region], country: region };
    }
    if (region && EURO_REGIONS.has(region)) {
        return { currencyCode: CurrencyCode.EUR, country: region };
    }
    return { currencyCode: CurrencyCode.USD, country: 'US' };
}

function slugify(name: string): string {
    return name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 35)
        .replace(/^-+|-+$/g, '');
}

function randomSuffix(): string {
    return Array.from(randomBytes(4), byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

function isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string; driverError?: { code?: string } })?.driverError?.code ?? (error as { code?: string })?.code;
    return code === '23505';
}

@Injectable()
export class StoreProvisioningService {
    constructor(
        private connection: TransactionalConnection,
        private platform: PlatformContextService,
        private channelService: ChannelService,
        private sellerService: SellerService,
        private tax: StoreTaxService,
        private stockLocationService: StockLocationService,
        private shippingMethodService: ShippingMethodService,
        private paymentMethodService: PaymentMethodService,
        private externalAuth: ExternalAuthenticationService,
        private tenantRoles: TenantRolesService,
        private domains: StoreDomainService,
        private eventBus: EventBus,
    ) {}

    async createStore(ctx: RequestContext, input: CreateStoreInput): Promise<CreatedStore> {
        const userId = ctx.activeUserId;
        if (!userId) {
            throw new ForbiddenError();
        }
        const name = validStoreName(input.name);
        const limit = maxStoresPerAccount();
        if ((await this.tenantRoles.ownedStoreCount(ctx, userId)) >= limit) {
            throw new UserInputError(`An account can own up to ${limit} stores`);
        }
        const platformCtx = await this.platform.superadmin();
        return this.withCodeRetry(() =>
            this.connection.withTransaction(platformCtx, txCtx =>
                this.provision(txCtx, { name, ownerUserId: userId, locale: input.locale?.trim() || undefined }),
            ),
        );
    }

    async seedStore(input: SeedStoreInput): Promise<{ channel: Channel; created: CreatedStore }> {
        const ctx = await this.platform.superadmin();
        const created = await this.connection.withTransaction(ctx, async txCtx => {
            const owner = await this.seedAdministrator(txCtx, input.admin);
            return this.provision(txCtx, {
                name: input.storeName,
                ownerUserId: owner.id,
                code: input.code,
                currencyCode: input.currencyCode,
                country: input.country,
            });
        });
        const channel = await this.channelService.findOne(ctx, created.id);
        if (!channel) {
            throw new Error(`The store ${created.code} was not created`);
        }
        return { channel, created };
    }

    async administratorExists(admin: Pick<StoreAdministrator, 'emailAddress' | 'externalIdentifier'>): Promise<boolean> {
        const ctx = await this.platform.superadmin();
        if (
            admin.externalIdentifier &&
            (await this.externalAuth.findAdministratorUser(ctx, OIDC_STRATEGY_NAME, admin.externalIdentifier))
        ) {
            return true;
        }
        return (
            (await this.connection
                .getRepository(ctx, Administrator)
                .createQueryBuilder('administrator')
                .where('LOWER(administrator.emailAddress) = :email', { email: normalizeEmailAddress(admin.emailAddress) })
                .andWhere('administrator.deletedAt IS NULL')
                .getCount()) > 0
        );
    }

    private async provision(ctx: RequestContext, input: ProvisionInput): Promise<CreatedStore> {
        const setup = storeSetupForLocale(input.locale);
        const currencyCode = input.currencyCode ?? setup.currencyCode;
        const country = input.country ?? setup.country;
        const zone = await this.tax.countryZone(ctx, country);
        if (!zone) {
            throw new Error(`There is no zone for ${country}`);
        }
        const code = input.code ?? (await this.availableCode(ctx, input.name));
        const storefrontUrl = storefrontUrlFor(code);
        const seller = await this.sellerService.create(ctx, { name: input.name });
        const channel = await this.channelService.create(ctx, {
            code,
            token: `${code}-${randomBytes(12).toString('hex')}`,
            defaultLanguageCode: LanguageCode.en,
            availableLanguageCodes: [LanguageCode.en],
            defaultCurrencyCode: currencyCode,
            availableCurrencyCodes: [currencyCode],
            pricesIncludeTax: false,
            defaultShippingZoneId: zone.id,
            defaultTaxZoneId: zone.id,
            sellerId: seller.id,
            customFields: { storefrontName: input.name },
        });
        if (isGraphQlErrorResult(channel)) {
            throw new Error(`Could not create the store ${code}: ${channel.message}`);
        }
        await this.tax.createStoreCategory(ctx, channel);
        await this.domains.add(ctx, channel.id, code);
        const warehouse = await this.stockLocationService.create(ctx, { name: `${input.name} warehouse`, description: '' });
        await this.channelService.assignToChannels(ctx, StockLocation, warehouse.id, [channel.id]);
        for (const method of SHIPPING_METHODS) {
            const shipping = await this.shippingMethodService.create(ctx, {
                code: `${code}-${normalizeString(method.name, '-')}`,
                fulfillmentHandler: shipmentHandler.code,
                checker: { code: defaultShippingEligibilityChecker.code, arguments: [{ name: 'orderMinimum', value: '0' }] },
                calculator: {
                    code: defaultShippingCalculator.code,
                    arguments: [
                        { name: 'rate', value: String(method.price) },
                        { name: 'taxRate', value: '0' },
                        { name: 'includesTax', value: 'auto' },
                    ],
                },
                translations: [{ languageCode: LanguageCode.en, name: method.name, description: '' }],
            });
            await this.channelService.assignToChannels(ctx, ShippingMethod, shipping.id, [channel.id]);
        }
        for (const method of paymentMethodsFor(code)) {
            const payment = await this.paymentMethodService.create(ctx, method);
            await this.channelService.assignToChannels(ctx, PaymentMethod, payment.id, [channel.id]);
        }
        const roles = await this.tenantRoles.createStoreRoles(ctx, channel, input.name);
        await this.tenantRoles.grantRole(ctx, input.ownerUserId, roles.owner);
        await this.eventBus.publish(new StoreEvent(ctx, channel, 'created', input.ownerUserId));
        return { id: channel.id, code, token: channel.token, name: input.name, storefrontUrl };
    }

    private async withCodeRetry<T>(work: () => Promise<T>): Promise<T> {
        for (let attempt = 1; ; attempt++) {
            try {
                return await work();
            } catch (error) {
                if (attempt >= CODE_ATTEMPTS || !isUniqueViolation(error)) {
                    throw error;
                }
            }
        }
    }

    private async availableCode(ctx: RequestContext, storeName: string): Promise<string> {
        const base = slugify(storeName) || 'store';
        const channels = this.connection.getRepository(ctx, Channel);
        const roles = this.connection.getRepository(ctx, Role);
        let code = base;
        while (
            addressProblem(code) ||
            (await channels.exists({ where: { code } })) ||
            (await roles.exists({ where: { code: In([ownerRoleCode(code), staffRoleCode(code)]) } })) ||
            (await this.domains.isTaken(ctx, code))
        ) {
            code = `${base}-${randomSuffix()}`;
        }
        return code;
    }

    private async seedAdministrator(ctx: RequestContext, admin: StoreAdministrator): Promise<User> {
        const emailAddress = normalizeEmailAddress(admin.emailAddress);
        const base: Role = await this.tenantRoles.baseMerchantRole(ctx);
        if (admin.externalIdentifier) {
            return this.externalAuth.createAdministratorAndUser(ctx, {
                strategy: OIDC_STRATEGY_NAME,
                externalIdentifier: admin.externalIdentifier,
                identifier: emailAddress,
                emailAddress,
                firstName: admin.firstName,
                lastName: admin.lastName,
                roles: [base],
            });
        }
        const user = await this.connection
            .getRepository(ctx, User)
            .save(new User({ identifier: emailAddress, verified: true, roles: [base], authenticationMethods: [] }));
        await this.connection
            .getRepository(ctx, Administrator)
            .save(new Administrator({ emailAddress, firstName: admin.firstName, lastName: admin.lastName, user }));
        return user;
    }
}
