#!/usr/bin/env node
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(api, query, { token, bearer, variables } = {}) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'vendure-token': token } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errorOf = body => body.errors?.[0]?.message ?? '';
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;

async function merchant(label, name) {
    const signIn = await signInWithTestIssuer({ api: 'admin-api', email: `${label}-${stamp}@example.com`, givenName: label });
    const store = (
        await gql('admin-api', 'mutation($input: CreateStoreInput!) { createStore(input: $input) { id code token } }', {
            bearer: signIn.token,
            variables: { input: { name, locale: 'en-US' } },
        })
    ).data?.createStore;
    return { store, as: (query, variables) => gql('admin-api', query, { token: store?.token, bearer: signIn.token, variables }) };
}

const TAX = '{ storeTax { homeRegion { code name } homeRate pricesIncludeTax rates { region { code } percentage } } }';
const SET = 'mutation($code: String!, $p: Float!) { setStoreTaxRate(regionCode: $code, percentage: $p) { homeRate rates { region { code } percentage } } }';
const REMOVE = 'mutation($code: String!) { removeStoreTaxRate(regionCode: $code) { homeRate rates { region { code } } } }';

const tara = await merchant('tara', `Tara Tees ${stamp}`);
const fresh = (await tara.as(TAX)).data?.storeTax;
check('a new store sells from its country with no rates', fresh?.homeRegion?.code === 'US' && fresh.homeRate === 0 && fresh.rates.length === 0, JSON.stringify(fresh));

const regions = (await tara.as('{ taxRegions { code name kind zoneId } }')).data?.taxRegions ?? [];
const regionOf = code => regions.find(region => region.code === code);
check(
    'regions cover every country, the US states and DC, and Canada',
    regions.filter(r => r.kind === 'STATE_OR_PROVINCE').length === 64 && regions.length > 300 && !!regionOf('US-DC') && !!regionOf('CA-QC') && !!regionOf('GB'),
    `${regions.length} regions`,
);

const ny = await tara.as(SET, { code: 'US-NY', p: 8.875 });
check('the owner sets a state rate with three decimals', ny.data?.setStoreTaxRate?.rates?.some(r => r.region.code === 'US-NY' && r.percentage === 8.875), errorOf(ny));
await tara.as(SET, { code: 'US', p: 4 });
check('a rate above 50% is refused', /0 to 50%/.test(errorOf(await tara.as(SET, { code: 'US-CA', p: 60 }))));
check('an unknown region is refused', /Choose a country/.test(errorOf(await tara.as(SET, { code: 'XX-YY', p: 5 }))));

const product = (
    await tara.as('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', {
        input: { translations: [{ languageCode: 'en', name: `Taxed tee ${stamp}`, slug: `taxed-tee-${stamp}`, description: '' }] },
    })
).data?.createProduct;
const globalCategory = (await gql('admin-api', '{ taxCategories { items { id name } } }', { bearer: (await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] })).token })).data
    ?.taxCategories?.items?.find(c => c.name === 'Standard Tax');
const created = await tara.as('mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id taxCategory { id name } } }', {
    input: [{ productId: product?.id, sku: `TAX-${stamp}`, price: 10000, stockOnHand: 50, taxCategoryId: globalCategory?.id, translations: [{ languageCode: 'en', name: 'Tee' }] }],
});
const variant = created.data?.createProductVariants?.[0];
const own = (await tara.as('{ taxCategories { items { id name } } }')).data?.taxCategories?.items ?? [];
check("the owner only sees the store's own tax category", own.length === 1 && own[0].name === 'Standard rate', JSON.stringify(own));
check("a new variant gets the store's category, not a shared one", variant?.taxCategory?.id === own[0]?.id, JSON.stringify(variant?.taxCategory));

const shopper = await signInWithTestIssuer({ channelToken: tara.store?.token, email: `tax-shopper-${stamp}@example.com` });
const shop = (query, variables) => gql('shop-api', query, { token: tara.store?.token, bearer: shopper.token, variables });
await shop(`mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 1) { __typename } }`);
const line = async () => (await shop('{ activeOrder { lines { unitPriceWithTax taxRate } } }')).data?.activeOrder?.lines?.[0];
check('before an address, the cart uses the home region (the country rate)', (await line())?.taxRate === 4, JSON.stringify(await line()));
const shipTo = (countryCode, province) =>
    shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
        input: { fullName: 'Pat', streetLine1: '1 Main St', city: 'Town', postalCode: '10001', countryCode, province },
    });
await shipTo('US', 'NY');
const inNy = await line();
check('a New York address pays the New York rate', inNy?.taxRate === 8.875 && inNy.unitPriceWithTax === 10888, JSON.stringify(inNy));
await shipTo('US', 'NJ');
check('a state without its own rate pays the country rate', (await line())?.taxRate === 4);
await shipTo('US', 'New York');
check('a state given by name is recognised', (await line())?.taxRate === 8.875);
await shipTo('GB');
check('a country without a rate pays no tax', (await line())?.taxRate === 0);

const searchPrice = async () => {
    const result = await gql('shop-api', `{ search(input: { term: "Taxed tee ${stamp}", groupByProduct: false }) { items { priceWithTax { ... on SinglePrice { value } } } } }`, {
        token: tara.store?.token,
    });
    return result.data?.search?.items?.[0]?.priceWithTax?.value;
};
let listed;
for (let attempt = 0; attempt < 100 && listed !== 10400; attempt++) {
    await sleep(500);
    listed = await searchPrice();
}
check('search shows prices with the home rate', listed === 10400, String(listed));

const shopperTwo = await signInWithTestIssuer({ channelToken: tara.store?.token, email: `tax-cart-${stamp}@example.com` });
const cartTwo = query => gql('shop-api', query, { token: tara.store?.token, bearer: shopperTwo.token });
await cartTwo(`mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 1) { __typename } }`);
const nyZone = regionOf('US-NY')?.zoneId;
const moved = await tara.as('mutation($input: UpdateStoreProfileInput!) { updateStoreProfile(input: $input) { sellingRegion { id name } } }', { input: { sellingRegionId: nyZone } });
check('the owner moves the store to New York', moved.data?.updateStoreProfile?.sellingRegion?.id === nyZone, errorOf(moved));
check('listings now use the New York rate', (await tara.as(TAX)).data?.storeTax?.homeRate === 8.875);
const repriced = (await cartTwo('{ activeOrder { lines { taxRate } } }')).data?.activeOrder?.lines?.[0]?.taxRate;
check('a cart in progress is re-priced after the region change', repriced === 8.875, String(repriced));
for (let attempt = 0; attempt < 30 && listed !== 10888; attempt++) {
    await sleep(500);
    listed = await searchPrice();
}
check('search is rebuilt with the New York rate', listed === 10888, String(listed));
await tara.as(REMOVE, { code: 'US-NY' });
const fallback = (await tara.as(TAX)).data?.storeTax;
check('without a New York rate, listings use the country rate', fallback?.homeRegion?.code === 'US-NY' && fallback.homeRate === 4, JSON.stringify(fallback));
check('the cart is re-priced after the rate is removed', (await cartTwo('{ activeOrder { lines { taxRate } } }')).data?.activeOrder?.lines?.[0]?.taxRate === 4);
const europe = (await tara.as('{ zones(options: { filter: { name: { eq: "Europe" } } }) { items { id } } }')).data?.zones?.items?.[0]?.id;
check(
    'a continent is refused as a selling region',
    /Choose a country/.test(errorOf(await tara.as('mutation($input: UpdateStoreProfileInput!) { updateStoreProfile(input: $input) { name } }', { input: { sellingRegionId: europe } }))),
);

let activity = [];
for (let attempt = 0; attempt < 20 && !activity.some(e => e.summary.startsWith('Removed the tax rate')); attempt++) {
    await sleep(250);
    activity = (await tara.as('{ storeActivity(options: { take: 20, entity: "TaxRate" }) { items { summary } } }')).data?.storeActivity?.items ?? [];
}
check(
    "rate changes are in the store's activity log",
    activity.some(e => e.summary === 'Set the tax rate for New York, United States of America to 8.875%') &&
        activity.some(e => e.summary === 'Removed the tax rate for New York, United States of America (8.875%)'),
    activity.map(e => e.summary).join(' | '),
);

const other = await merchant('omar', `Omar Outfit ${stamp}`);
await other.as(SET, { code: 'US-TX', p: 6.25 });
const otherCategory = (await other.as('{ taxCategories { items { id } } }')).data?.taxCategories?.items?.[0]?.id;
const otherRate = (await other.as('{ taxRates { items { id } } }')).data?.taxRates?.items?.[0]?.id;
const taraRates = (await tara.as('{ taxRates { items { id category { id } } } }')).data?.taxRates?.items ?? [];
check("an owner only sees their own store's rates", taraRates.length > 0 && taraRates.every(r => r.category.id === own[0]?.id), `${taraRates.length} rates`);
check("another store's rate can't be read", (await tara.as(`{ taxRate(id: "${otherRate}") { id } }`)).data?.taxRate === null);
check("another store's category can't be read", (await tara.as(`{ taxCategory(id: "${otherCategory}") { id } }`)).data?.taxCategory === null);
check(
    "a variant can't use another store's category",
    forbidden(
        await tara.as('mutation($input: [UpdateProductVariantInput!]!) { updateProductVariants(input: $input) { id } }', { input: [{ id: variant?.id, taxCategoryId: otherCategory }] }),
    ),
);
check("merchants can't create Vendure tax rates directly", forbidden(await tara.as(`mutation { createTaxRate(input: { name: "x", enabled: true, value: 1, categoryId: "${own[0]?.id}", zoneId: "${nyZone}" }) { id } }`)));

await tara.as('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: `tax-staff-${stamp}@example.com`, role: 'STAFF' } });
const staff = await signInWithTestIssuer({ api: 'admin-api', email: `tax-staff-${stamp}@example.com` });
const asStaff = (query, variables) => gql('admin-api', query, { token: tara.store?.token, bearer: staff.token, variables });
check("staff can't see the store's tax", forbidden(await asStaff(TAX)));
check("staff can't change rates", forbidden(await asStaff(SET, { code: 'US-NY', p: 1 })));

const provinces = (await gql('shop-api', '{ ca: availableProvinces(countryCode: "CA") { code name } gb: availableProvinces(countryCode: "GB") { code } }', { token: tara.store?.token })).data;
check('the storefront lists Canadian provinces, and none for Britain', provinces?.ca?.length === 13 && provinces.ca.some(p => p.code === 'ON') && provinces?.gb?.length === 0);

console.log(failures ? `${failures} tax check(s) failed` : 'All tax checks passed');
process.exit(failures ? 1 : 0);
