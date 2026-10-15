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
    manualFulfillmentHandler,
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
    ZoneService,
} from '@vendure/core';
import { randomBytes } from 'node:crypto';
import { OIDC_STRATEGY_NAME } from '../../tenancy/oidc-identity';
import { PlatformContextService } from '../../tenancy/services/platform-context.service';
import { TenantRolesService } from '../../tenancy/services/tenant-roles.service';
import { StoreEvent } from '../store.events';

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
    zone?: string;
    admin: StoreAdministrator;
}

interface ProvisionInput {
    name: string;
    ownerUserId: ID;
    locale?: string;
    code?: string;
    currencyCode?: CurrencyCode;
    zone?: string;
}

const SHIPPING_METHODS = [
    { name: 'Standard Shipping', price: 800 },
    { name: 'Express Shipping', price: 1800 },
];
const PAYMENT_METHODS = [
    { name: 'Card (test)', handler: { code: dummyPaymentHandler.code, arguments: [{ name: 'automaticSettle', value: 'true' }] } },
];

const REGIONS: Record<string, { currencyCode: CurrencyCode; zone: string }> = {
    US: { currencyCode: CurrencyCode.USD, zone: 'Americas' },
    CA: { currencyCode: CurrencyCode.CAD, zone: 'Americas' },
    GB: { currencyCode: CurrencyCode.GBP, zone: 'Europe' },
    AU: { currencyCode: CurrencyCode.AUD, zone: 'Oceania' },
};
const EURO_REGIONS = new Set('AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' '));
const RESERVED_CODES = new Set(
    'accounts admin api app assets auth cdn dashboard default help internal mail media shop static status store support www'.split(' '),
);
const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const MAX_NAME_LENGTH = 60;
const CODE_ATTEMPTS = 3;

export function maxStoresPerAccount(): number {
    const value = Number(process.env.MAX_STORES_PER_ACCOUNT);
    return Number.isInteger(value) && value > 0 ? value : 10;
}

export function storeSetupForLocale(locale?: string): { currencyCode: CurrencyCode; zone: string } {
    let region: string | undefined;
    try {
        region = locale ? new Intl.Locale(locale).maximize().region : undefined;
    } catch {
        region = undefined;
    }
    if (region && REGIONS[region]) {
        return REGIONS[region];
    }
    if (region && EURO_REGIONS.has(region)) {
        return { currencyCode: CurrencyCode.EUR, zone: 'Europe' };
    }
    return REGIONS.US;
}

export function storefrontUrlFor(code: string): string {
    const template = process.env.STOREFRONT_URL_TEMPLATE ?? 'http://{code}.localhost:4200';
    return template.replace('{code}', code).replace(/\/+$/, '');
}

function slugify(name: string): string {
    return name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 40)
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
        private zoneService: ZoneService,
        private stockLocationService: StockLocationService,
        private shippingMethodService: ShippingMethodService,
        private paymentMethodService: PaymentMethodService,
        private externalAuth: ExternalAuthenticationService,
        private tenantRoles: TenantRolesService,
        private eventBus: EventBus,
    ) {}

    async createStore(ctx: RequestContext, input: CreateStoreInput): Promise<CreatedStore> {
        const userId = ctx.activeUserId;
        if (!userId) {
            throw new ForbiddenError();
        }
        const name = input.name?.trim() ?? '';
        if (!name || name.length > MAX_NAME_LENGTH) {
            throw new UserInputError(`A store name is 1 to ${MAX_NAME_LENGTH} characters`);
        }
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
                zone: input.zone,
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
        const zoneName = input.zone ?? setup.zone;
        const zone = (await this.zoneService.findAll(ctx)).items.find(z => z.name === zoneName);
        if (!zone) {
            throw new Error(`Zone ${zoneName} does not exist`);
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
            customFields: { storefrontName: input.name, storefrontDomains: [new URL(storefrontUrl).hostname] },
        });
        if (isGraphQlErrorResult(channel)) {
            throw new Error(`Could not create the store ${code}: ${channel.message}`);
        }
        const warehouse = await this.stockLocationService.create(ctx, { name: `${input.name} warehouse`, description: '' });
        await this.channelService.assignToChannels(ctx, StockLocation, warehouse.id, [channel.id]);
        for (const method of SHIPPING_METHODS) {
            const shipping = await this.shippingMethodService.create(ctx, {
                code: `${code}-${normalizeString(method.name, '-')}`,
                fulfillmentHandler: manualFulfillmentHandler.code,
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
        for (const method of PAYMENT_METHODS) {
            const payment = await this.paymentMethodService.create(ctx, {
                code: `${code}-${normalizeString(method.name, '-')}`,
                enabled: true,
                handler: method.handler,
                translations: [{ languageCode: LanguageCode.en, name: method.name, description: '' }],
            });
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
        let code = base;
        while (RESERVED_CODES.has(code) || (await channels.exists({ where: { code } }))) {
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
