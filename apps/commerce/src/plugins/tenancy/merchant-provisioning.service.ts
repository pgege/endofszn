import { Injectable } from '@nestjs/common';
import { normalizeString } from '@vendure/common/lib/normalize-string';
import {
    Administrator,
    Channel,
    ChannelService,
    ConfigService,
    CurrencyCode,
    defaultShippingCalculator,
    defaultShippingEligibilityChecker,
    dummyPaymentHandler,
    ExternalAuthenticationService,
    isGraphQlErrorResult,
    LanguageCode,
    manualFulfillmentHandler,
    normalizeEmailAddress,
    PaymentMethodService,
    RequestContext,
    RequestContextService,
    Role,
    RoleService,
    SellerService,
    ShippingMethodService,
    StockLocationService,
    TransactionalConnection,
    User,
    ZoneService,
} from '@vendure/core';
import { randomBytes } from 'node:crypto';
import { OIDC_STRATEGY_NAME } from './oidc-identity';
import { TENANT_ADMIN_PERMISSIONS } from './tenant-permissions';

export interface MerchantAdmin {
    emailAddress: string;
    firstName: string;
    lastName: string;
    externalIdentifier?: string;
}

export interface ProvisionMerchantInput {
    storeName: string;
    locale?: string;
    code?: string;
    currencyCode?: CurrencyCode;
    zone?: string;
    admin: MerchantAdmin;
}

export interface ProvisionedMerchant {
    channel: Channel;
    code: string;
    storefrontUrl: string;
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
const EURO_REGIONS = new Set(
    'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' '),
);
const RESERVED_CODES = new Set(
    'accounts admin api app assets auth cdn dashboard default help internal mail media shop static status store support www'.split(' '),
);
const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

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

@Injectable()
export class MerchantProvisioningService {
    constructor(
        private connection: TransactionalConnection,
        private configService: ConfigService,
        private requestContextService: RequestContextService,
        private channelService: ChannelService,
        private sellerService: SellerService,
        private zoneService: ZoneService,
        private stockLocationService: StockLocationService,
        private shippingMethodService: ShippingMethodService,
        private paymentMethodService: PaymentMethodService,
        private roleService: RoleService,
        private externalAuth: ExternalAuthenticationService,
    ) {}

    async findAdministrator(admin: Pick<MerchantAdmin, 'emailAddress' | 'externalIdentifier'>): Promise<boolean> {
        const ctx = await this.superadminContext();
        if (
            admin.externalIdentifier &&
            (await this.externalAuth.findAdministratorUser(ctx, OIDC_STRATEGY_NAME, admin.externalIdentifier))
        ) {
            return true;
        }
        const count = await this.connection
            .getRepository(ctx, Administrator)
            .createQueryBuilder('administrator')
            .where('LOWER(administrator.emailAddress) = :email', { email: normalizeEmailAddress(admin.emailAddress) })
            .andWhere('administrator.deletedAt IS NULL')
            .getCount();
        return count > 0;
    }

    async provision(input: ProvisionMerchantInput): Promise<ProvisionedMerchant> {
        let ctx = await this.superadminContext();
        const setup = storeSetupForLocale(input.locale);
        const currencyCode = input.currencyCode ?? setup.currencyCode;
        const zoneName = input.zone ?? setup.zone;
        const zone = (await this.zoneService.findAll(ctx)).items.find(z => z.name === zoneName);
        if (!zone) {
            throw new Error(`Zone ${zoneName} does not exist`);
        }
        const code = input.code ?? (await this.availableCode(ctx, input.storeName));
        const storefrontUrl = storefrontUrlFor(code);
        const seller = await this.sellerService.create(ctx, { name: input.storeName });
        const created = await this.channelService.create(ctx, {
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
            customFields: { storefrontName: input.storeName, storefrontDomains: [new URL(storefrontUrl).hostname] },
        });
        if (isGraphQlErrorResult(created)) {
            throw new Error(`Could not create the store ${code}: ${created.message}`);
        }
        ctx = await this.superadminContext(created);
        await this.stockLocationService.create(ctx, { name: `${input.storeName} warehouse`, description: '' });
        for (const method of SHIPPING_METHODS) {
            await this.shippingMethodService.create(ctx, {
                code: normalizeString(method.name, '-'),
                fulfillmentHandler: manualFulfillmentHandler.code,
                checker: {
                    code: defaultShippingEligibilityChecker.code,
                    arguments: [{ name: 'orderMinimum', value: '0' }],
                },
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
        }
        for (const method of PAYMENT_METHODS) {
            await this.paymentMethodService.create(ctx, {
                code: normalizeString(method.name, '-'),
                enabled: true,
                handler: method.handler,
                translations: [{ languageCode: LanguageCode.en, name: method.name, description: '' }],
            });
        }
        const role = await this.roleService.create(ctx, {
            code: `${code}-admin`,
            description: `${input.storeName} administrators`,
            permissions: TENANT_ADMIN_PERMISSIONS,
            channelIds: [created.id],
        });
        await this.createAdministrator(ctx, input.admin, role);
        return { channel: created, code, storefrontUrl };
    }

    private async availableCode(ctx: RequestContext, storeName: string): Promise<string> {
        const base = slugify(storeName) || 'store';
        const taken = new Set((await this.channelService.findAll(ctx)).items.map(channel => channel.code));
        let code = base;
        while (RESERVED_CODES.has(code) || taken.has(code)) {
            code = `${base}-${randomSuffix()}`;
        }
        return code;
    }

    private async createAdministrator(ctx: RequestContext, admin: MerchantAdmin, role: Role): Promise<void> {
        const emailAddress = normalizeEmailAddress(admin.emailAddress);
        if (admin.externalIdentifier) {
            await this.externalAuth.createAdministratorAndUser(ctx, {
                strategy: OIDC_STRATEGY_NAME,
                externalIdentifier: admin.externalIdentifier,
                identifier: emailAddress,
                emailAddress,
                firstName: admin.firstName,
                lastName: admin.lastName,
                roles: [role],
            });
            return;
        }
        const user = await this.connection
            .getRepository(ctx, User)
            .save(new User({ identifier: emailAddress, verified: true, roles: [role], authenticationMethods: [] }));
        await this.connection
            .getRepository(ctx, Administrator)
            .save(new Administrator({ emailAddress, firstName: admin.firstName, lastName: admin.lastName, user }));
    }

    private async superadminContext(channel?: Channel): Promise<RequestContext> {
        const identifier = this.configService.authOptions.superadminCredentials?.identifier ?? 'superadmin';
        const superadmin = await this.connection.rawConnection
            .getRepository(User)
            .findOne({ where: { identifier }, relations: { roles: { channels: true } } });
        if (!superadmin) {
            throw new Error('The superadmin user does not exist yet. Start the commerce server once to create it.');
        }
        return this.requestContextService.create({ apiType: 'admin', user: superadmin, channelOrToken: channel });
    }
}
