import {
    bootstrapWorker,
    Channel,
    ChannelService,
    ConfigService,
    CountryService,
    InitialData,
    LanguageCode,
    Logger,
    ProductVariantPrice,
    RequestContextService,
    SearchService,
    TransactionalConnection,
    User,
} from '@vendure/core';
import { importProductsFromCsv, populateCollections, populateInitialData } from '@vendure/core/cli';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { StoreProvisioningService } from '../plugins/stores/services/store-provisioning.service';
import { StoreTaxService } from '../plugins/stores/services/store-tax.service';
import { config } from '../vendure-config';
import { MERCHANTS } from './merchants';

const LOG = 'seed';
const referenceData = JSON.parse(readFileSync(path.join(__dirname, 'reference-data.json'), 'utf8')) as InitialData;

async function main() {
    const { app } = await bootstrapWorker(config);
    const connection = app.get(TransactionalConnection);
    const requestContextService = app.get(RequestContextService);
    const channelService = app.get(ChannelService);
    const countryService = app.get(CountryService);
    const searchService = app.get(SearchService);
    const provisioning = app.get(StoreProvisioningService);
    const storeTax = app.get(StoreTaxService);
    const superadminIdentifier = app.get(ConfigService).authOptions.superadminCredentials?.identifier ?? 'superadmin';

    const adminContext = async (channel?: Channel) => {
        const superadmin = await connection.rawConnection.getRepository(User).findOne({
            where: { identifier: superadminIdentifier },
            relations: { roles: { channels: true } },
        });
        if (!superadmin) {
            throw new Error('The superadmin user does not exist yet. Start the commerce server once to create it.');
        }
        return requestContextService.create({ apiType: 'admin', user: superadmin, channelOrToken: channel });
    };
    const ctx = await adminContext();

    if ((await countryService.findAll(ctx)).totalItems === 0) {
        Logger.info('Seeding countries, zones and tax rates', LOG);
        await populateInitialData(app, { ...referenceData, shippingMethods: [], paymentMethods: [], collections: [] });
    }
    await storeTax.alignRegions();

    const channels = (await channelService.findAll(ctx)).items;
    for (const merchant of MERCHANTS) {
        if (channels.some(channel => channel.code === merchant.code)) {
            Logger.info(`${merchant.name} already exists, skipping`, LOG);
            continue;
        }
        const { channel } = await provisioning.seedStore({
            storeName: merchant.name,
            code: merchant.code,
            currencyCode: merchant.currency,
            country: merchant.country,
            admin: merchant.admin,
        });

        const progress = await importProductsFromCsv(app, path.join(__dirname, merchant.productsCsv), LanguageCode.en, channel);
        if (progress.errors?.length) {
            throw new Error(`Product import for ${merchant.name} failed:\n${progress.errors.join('\n')}`);
        }
        await connection.rawConnection
            .getRepository(ProductVariantPrice)
            .update({ channelId: channel.id }, { currencyCode: merchant.currency });
        await populateCollections(
            app,
            {
                ...referenceData,
                collections: merchant.collections.map(collection => ({
                    name: collection.name,
                    filters: [
                        {
                            code: 'facet-value-filter',
                            args: { facetValueNames: collection.facetValues, containsAny: false },
                        },
                    ],
                })),
            },
            channel,
        );
        await searchService.reindex(await adminContext(channel));
        Logger.info(`Seeded ${merchant.name}: ${progress.imported} products, admin ${merchant.admin.emailAddress}`, LOG);
    }
    await storeTax.alignStores();

    await app.close();
}

main()
    .then(() => process.exit(0))
    .catch(err => {
        console.error(err);
        process.exit(1);
    });
