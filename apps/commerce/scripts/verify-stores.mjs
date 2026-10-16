#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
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
const errorOf = body => body.errors?.[0]?.message;
const lookup = async host => {
    const res = await fetch(`${base}/api/commerce/storefront?host=${host}`);
    return res.ok ? res.json() : null;
};
const hostOf = url => new URL(url).host;

async function newMerchant(label, storeName, locale = 'en-US') {
    const signIn = await signInWithTestIssuer({ api: 'admin-api', email: `${label}-${stamp}@example.com` });
    const created = await gql('admin-api', 'mutation($input: CreateStoreInput!) { createStore(input: $input) { id code token } }', {
        bearer: signIn.token,
        variables: { input: { name: storeName, locale } },
    });
    const store = created.data?.createStore;
    return { bearer: signIn.token, store, as: (query, variables) => gql('admin-api', query, { token: store?.token, bearer: signIn.token, variables }) };
}

const PROFILE = `id name address storefrontUrl formerAddresses { address redirectsUntil } currencyCode currencyCodes pricesIncludeTax sellingRegion { id name }`;
const update = (merchant, input) =>
    merchant.as(`mutation($input: UpdateStoreProfileInput!) { updateStoreProfile(input: $input) { ${PROFILE} } }`, { input });

const mira = await newMerchant('mira', `Mira Goods ${stamp}`);
check('a new merchant creates a store', !!mira.store?.token);
const profile = (await mira.as(`{ storeProfile { ${PROFILE} } }`)).data?.storeProfile;
check(
    'storeProfile shows the new store',
    profile?.name === `Mira Goods ${stamp}` && profile?.address === mira.store?.code && profile?.currencyCode === 'USD',
    `${profile?.address} ${profile?.currencyCode} ${profile?.sellingRegion?.name}`,
);
check('the store sells from the United States by default', profile?.sellingRegion?.name === 'United States of America');

const renamed = (await update(mira, { name: `Mira & Co ${stamp}` })).data?.updateStoreProfile;
check('the owner renames the store', renamed?.name === `Mira & Co ${stamp}`);
check('the storefront shows the new name', (await lookup(hostOf(profile.storefrontUrl)))?.name === `Mira & Co ${stamp}`);

const newAddress = `mira-${stamp}`;
const moved = await update(mira, { address: newAddress });
const movedProfile = moved.data?.updateStoreProfile;
check('the owner changes the address', movedProfile?.address === newAddress, errorOf(moved));
const atNew = await lookup(hostOf(movedProfile?.storefrontUrl ?? 'http://none'));
check('the new address opens the store', atNew?.code === mira.store?.code && !atNew?.redirectTo);
const atOld = await lookup(hostOf(profile.storefrontUrl));
check('the old address redirects to the new one', atOld?.redirectTo === movedProfile?.storefrontUrl, atOld?.redirectTo);
const former = movedProfile?.formerAddresses?.[0];
const days = former ? Math.round((Date.parse(former.redirectsUntil) - Date.now()) / 86_400_000) : 0;
check('the old address is held for 90 days', former?.address === profile.address && days === 90, `${former?.address} ${days} days`);

const theo = await newMerchant('theo', `Theo Supply ${stamp}`);
check(
    "another merchant can't take an address that still redirects",
    /is taken/.test(errorOf(await update(theo, { address: profile.address })) ?? ''),
);
check('a reserved address is refused', /reserved/.test(errorOf(await update(theo, { address: 'admin' })) ?? ''));
check('an invalid address is refused', /3 to 40/.test(errorOf(await update(theo, { address: 'No Spaces!' })) ?? ''));

const contested = `contested-${stamp}`;
const race = await Promise.all([update(mira, { address: contested }), update(theo, { address: contested })]);
const winners = race.filter(result => result.data?.updateStoreProfile?.address === contested).length;
check('two merchants claiming one address: one wins', winners === 1, race.map(r => r.data?.updateStoreProfile?.address ?? errorOf(r)).join(' | '));

const product = (
    await mira.as(
        `mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }`,
        { input: { translations: [{ languageCode: 'en', name: `Tee ${stamp}`, slug: `tee-${stamp}`, description: '' }] } },
    )
).data?.createProduct;
const variant = (
    await mira.as(
        `mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }`,
        { input: [{ productId: product?.id, sku: `TEE-${stamp}`, price: 2500, stockOnHand: 20, translations: [{ languageCode: 'en', name: 'Tee' }] }] },
    )
).data?.createProductVariants?.[0];
check('the owner adds a product priced in USD', !!variant?.id);

const storeToken = mira.store?.token;
const shopper = await signInWithTestIssuer({ channelToken: storeToken, email: `shopper-${stamp}@example.com` });
const shop = query => gql('shop-api', query, { token: storeToken, bearer: shopper.token });
await shop(`mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 2) { __typename } }`);
const cart = async () => (await shop('{ activeOrder { currencyCode lines { unitPriceWithTax } } }')).data?.activeOrder;
check('a shopper has the product in a USD cart', (await cart())?.currencyCode === 'USD');

const prices = async () =>
    (await mira.as(`{ productVariant(id: "${variant?.id}") { price currencyCode prices { currencyCode price } } }`)).data?.productVariant;
const toCad = (await update(mira, { currencyCode: 'CAD' })).data?.updateStoreProfile;
const inCad = await prices();
check('the owner switches the store to CAD', toCad?.currencyCode === 'CAD' && inCad?.currencyCode === 'CAD' && inCad?.price === 2500, `${inCad?.currencyCode} ${inCad?.price}`);
check('the USD price is kept', inCad?.prices?.some(p => p.currencyCode === 'USD' && p.price === 2500), JSON.stringify(inCad?.prices));
check('the cart in progress is re-priced in CAD', (await cart())?.currencyCode === 'CAD');

await mira.as(`mutation { updateProductVariants(input: [{ id: "${variant?.id}", prices: [{ currencyCode: CAD, price: 3300 }] }]) { id } }`);
await update(mira, { currencyCode: 'USD' });
const back = await prices();
check('switching back to USD restores the USD price', back?.currencyCode === 'USD' && back?.price === 2500, `${back?.currencyCode} ${back?.price}`);
await update(mira, { currencyCode: 'CAD' });
check('switching to CAD again keeps the CAD price set meanwhile', (await prices())?.price === 3300);

let indexed;
for (let attempt = 0; attempt < 20 && indexed?.currencyCode !== 'CAD'; attempt++) {
    await sleep(500);
    indexed = (await gql('shop-api', `{ search(input: { term: "Tee ${stamp}", groupByProduct: false }) { items { currencyCode } } }`, { token: storeToken })).data
        ?.search?.items?.[0];
}
check("the store's search index is rebuilt in CAD", indexed?.currencyCode === 'CAD', indexed?.currencyCode);

const taxed = (await update(mira, { pricesIncludeTax: true })).data?.updateStoreProfile;
check('the owner makes prices include tax', taxed?.pricesIncludeTax === true);
check('the cart is re-priced with tax included', (await cart())?.lines?.[0]?.unitPriceWithTax === 3300, String((await cart())?.lines?.[0]?.unitPriceWithTax));

const ontario = (await mira.as('{ taxRegions { code zoneId } }')).data?.taxRegions?.find(region => region.code === 'CA-ON');
const moved2 = (await update(mira, { sellingRegionId: ontario?.zoneId })).data?.updateStoreProfile;
check('the owner changes the selling region to a province', moved2?.sellingRegion?.name === 'Ontario, Canada');

const several = await update(mira, { name: `Never ${stamp}`, address: 'admin' });
const after = (await mira.as(`{ storeProfile { name } }`)).data?.storeProfile;
check('a refused change leaves everything as it was', !!errorOf(several) && after?.name === `Mira & Co ${stamp}`, after?.name);

const northAdmin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const foreign = await gql('admin-api', `{ storeProfile { name } }`, { token: storeToken, bearer: northAdmin.token });
check("another store's admin can't read the profile", foreign.errors?.[0]?.extensions?.code === 'FORBIDDEN');
const foreignUpdate = await gql('admin-api', 'mutation { updateStoreProfile(input: { name: "Taken over" }) { name } }', {
    token: storeToken,
    bearer: northAdmin.token,
});
check("another store's admin can't change it", foreignUpdate.errors?.[0]?.extensions?.code === 'FORBIDDEN');
const platform = await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] });
check(
    'the default channel has no store profile',
    /Select a store/.test(errorOf(await gql('admin-api', '{ storeProfile { name } }', { bearer: platform.token })) ?? ''),
);

const platformAs = (query, variables) => gql('admin-api', query, { bearer: platform.token, variables });
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qc', sql], { stdio: 'pipe' });
const createRole = code =>
    platformAs('mutation($i: CreateRoleInput!) { createRole(input: $i) { id } }', {
        i: { code, description: 'Taken on purpose', permissions: ['Authenticated'], channelIds: [] },
    });

const takenCode = `taken-role-${stamp}`;
await createRole(`${takenCode}-admin`);
check('role codes are unique', !!(await createRole(`${takenCode}-admin`)).errors?.length);
const besideRole = await newMerchant('taken', `Taken Role ${stamp}`);
check('a new store skips a code whose roles exist', !!besideRole.store?.code && besideRole.store.code !== takenCode, besideRole.store?.code);
psql(`DELETE FROM role WHERE code = '${takenCode}-admin'`);

const failName = `Fail Inject ${stamp}`;
const failCode = `fail-inject-${stamp}`;
const trigger = `fail_inject_${stamp}`;
psql(
    `CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$; ` +
        `CREATE TRIGGER ${trigger} BEFORE INSERT ON role FOR EACH ROW WHEN (NEW.code LIKE '${failCode}%') EXECUTE FUNCTION ${trigger}();`,
);
let failed;
try {
    failed = await newMerchant('fail', failName);
} finally {
    psql(`DROP TRIGGER ${trigger} ON role; DROP FUNCTION ${trigger}();`);
}
const channelsNow = (await platformAs('{ channels(options: { take: 500 }) { items { code } } }')).data?.channels?.items ?? [];
const sellers = (await platformAs(`{ sellers(options: { filter: { name: { eq: "${failName}" } } }) { totalItems } }`)).data?.sellers?.totalItems;
const warehouses = (await platformAs(`{ stockLocations(options: { filter: { name: { eq: "${failName} warehouse" } } }) { totalItems } }`)).data
    ?.stockLocations?.totalItems;
check(
    'a store that fails while its roles are created leaves nothing behind',
    !failed.store && !channelsNow.some(c => c.code.startsWith(failCode)) && sellers === 0 && warehouses === 0 && !(await lookup(`${failCode}.localhost`)),
    `sellers=${sellers} warehouses=${warehouses}`,
);

console.log(failures ? `${failures} store check(s) failed` : 'All store checks passed');
process.exit(failures ? 1 : 0);
