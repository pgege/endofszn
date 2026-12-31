#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';
import { uploadChatFile } from './chat-upload.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
const email = `isolation-${stamp}@example.com`;
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(api, query, { token, bearer } = {}) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'vendure-token': token } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({ query }),
    });
    return { body: await res.json(), authToken: res.headers.get('vendure-auth-token') };
}

const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const typename = (body, field) => body.data?.[field]?.__typename;
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();
const lookup = query => fetch(`${base}/api/commerce/storefront?${query}`);

const north = await (await lookup('store=northside')).json();
const summit = await (await lookup('store=summit')).json();
check('storefront lookup resolves both merchants', north.code === 'northside' && summit.code === 'summit');
check('storefront lookup resolves a merchant by its domain', (await (await lookup('host=summit.localhost:4210')).json()).code === 'summit');
check('an unknown host is not a store', (await lookup('host=localhost:4210')).status === 404);

check('shop API refuses the default channel', forbidden((await gql('shop-api', '{ activeChannel { code } }')).body));

const skus = async store =>
    (await gql('shop-api', '{ search(input: { take: 100, groupByProduct: false }) { items { sku } } }', { token: store.token })).body.data?.search?.items?.map(i => i.sku) ?? [];
const northSkus = await skus(north);
const summitSkus = await skus(summit);
check('Northside search returns only Northside products', northSkus.length > 0 && northSkus.every(s => s.startsWith('NS-')), `${northSkus.length} variants`);
check('Summit search returns only Summit products', summitSkus.length > 0 && summitSkus.every(s => s.startsWith('SO-')), `${summitSkus.length} variants`);

for (const [label, mutation, field] of [
    ['login', 'login(username: "shopper@example.com", password: "anything-123") { __typename }', 'login'],
    ['registerCustomerAccount', `registerCustomerAccount(input: { emailAddress: "x-${email}", password: "abcdefgh12" }) { __typename }`, 'registerCustomerAccount'],
    ['requestPasswordReset', 'requestPasswordReset(emailAddress: "shopper@example.com") { __typename }', 'requestPasswordReset'],
    ['resetPassword', 'resetPassword(token: "nope", password: "abcdefgh12") { __typename }', 'resetPassword'],
]) {
    const result = await gql('shop-api', `mutation { ${mutation} }`, { token: north.token });
    check(`Shop API ${label} is refused`, typename(result.body, field) === 'NativeAuthStrategyError', typename(result.body, field) ?? result.body.errors?.[0]?.message);
}
for (const [label, mutation, field] of [
    ['login', 'login(username: "superadmin", password: "superadmin") { __typename }', 'login'],
    ['requestPasswordReset', 'requestPasswordReset(emailAddress: "admin@northside.test") { __typename }', 'requestPasswordReset'],
]) {
    const result = await gql('admin-api', `mutation { ${mutation} }`);
    check(`Admin API ${label} is refused`, typename(result.body, field) === 'NativeAuthStrategyError', typename(result.body, field) ?? result.body.errors?.[0]?.message);
}

const shopper = { email, givenName: 'Iso', familyName: 'Late' };
const northSignIn = await signInWithTestIssuer({ channelToken: north.token, ...shopper });
const summitSignIn = await signInWithTestIssuer({ channelToken: summit.token, ...shopper });
check('shopper signs in at Northside', northSignIn.result?.identifier === `northside:${email}` && !!northSignIn.token);
check('the same login signs in at Summit', summitSignIn.result?.identifier === `summit:${email}` && !!summitSignIn.token);

const me = (store, bearer) => gql('shop-api', '{ activeCustomer { id emailAddress firstName } }', { token: store.token, bearer });
const northMe = (await me(north, northSignIn.token)).body.data?.activeCustomer;
const summitMe = (await me(summit, summitSignIn.token)).body.data?.activeCustomer;
check('each store keeps its own customer', !!northMe && !!summitMe && northMe.id !== summitMe.id, `${northMe?.id} vs ${summitMe?.id}`);
check('the customer has the real email and name', northMe?.emailAddress === email && northMe?.firstName === 'Iso');
check('a Northside session is refused at Summit', forbidden((await me(summit, northSignIn.token)).body));

const again = await signInWithTestIssuer({ channelToken: north.token, ...shopper });
check('signing in again opens the same customer', (await me(north, again.token)).body.data?.activeCustomer?.id === northMe?.id);
const relinked = await signInWithTestIssuer({ channelToken: north.token, ...shopper, subject: `other-provider|${stamp}` });
check('a new provider subject relinks by verified email', (await me(north, relinked.token)).body.data?.activeCustomer?.id === northMe?.id);
const unverified = await signInWithTestIssuer({ channelToken: north.token, email: `unverified-${email}`, emailVerified: false });
check('an unverified email is refused', unverified.result?.authenticationError === 'The email address has not been verified', unverified.result?.authenticationError);
const wrongAudience = await signInWithTestIssuer({ channelToken: north.token, ...shopper, clientId: 'endofszn-test-merchant' });
check('a merchant token is refused by the Shop API', wrongAudience.result?.__typename === 'InvalidCredentialsError');
const expired = await signInWithTestIssuer({ channelToken: north.token, ...shopper, expiresIn: Math.floor(Date.now() / 1000) - 120 });
check('an expired token is refused', expired.result?.authenticationError === 'The sign-in token has expired', expired.result?.authenticationError);

const anyVariant = (await gql('shop-api', '{ search(input: { take: 1, inStock: true }) { items { productVariantId } } }', { token: north.token })).body.data
    ?.search?.items?.[0]?.productVariantId;
const guestCheckout = async guestEmail => {
    const cart = await gql('shop-api', `mutation { addItemToOrder(productVariantId: "${anyVariant}", quantity: 1) { __typename } }`, { token: north.token });
    return gql(
        'shop-api',
        `mutation { setCustomerForOrder(input: { emailAddress: "${guestEmail}", firstName: "G", lastName: "Uest" }) { __typename ... on Order { customer { id } } ... on ErrorResult { errorCode } } }`,
        { token: north.token, bearer: cart.authToken },
    );
};
const guest = await guestCheckout(`guest-${email}`);
check('a guest checks out on a guest record', typename(guest.body, 'setCustomerForOrder') === 'Order', guest.body.data?.setCustomerForOrder?.errorCode);
check(
    "the guest record isn't in any other store",
    psql(
        `SELECT string_agg(ch.code, ',') FROM customer c JOIN customer_channels_channel cc ON cc."customerId" = c.id JOIN channel ch ON ch.id = cc."channelId" WHERE c."emailAddress" = 'guest-${email}' AND ch.code <> '__default_channel__'`,
    ) === 'northside',
);
const guestWithAccountEmail = await guestCheckout(email);
const guestRecord = guestWithAccountEmail.body.data?.setCustomerForOrder?.customer?.id;
check("a guest using a shopper's email doesn't get their account", !!guestRecord && guestRecord !== northMe?.id && guestRecord !== summitMe?.id, `${guestRecord}`);

const shopperAtAdmin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test', clientId: 'endofszn-test-shopper' });
check('a shopper token is refused by the Admin API', shopperAtAdmin.result?.__typename === 'InvalidCredentialsError');
const newMerchant = await signInWithTestIssuer({ api: 'admin-api', email: `new-merchant-${stamp}@example.com` });
const storeCodes = user => (user?.channels ?? []).map(c => c.code).filter(code => code !== '__default_channel__');
check(
    'a merchant without a store signs in, with no store yet',
    newMerchant.result?.__typename === 'CurrentUser' && storeCodes(newMerchant.result).length === 0,
    newMerchant.result?.authenticationError,
);
const created = await gql('admin-api', `mutation { createStore(input: { name: "Verify ${stamp}", locale: "en-CA" }) { id code token } }`, {
    bearer: newMerchant.token,
});
const newStore = created.body.data?.createStore;
check('createStore creates a store for that merchant', !!newStore?.code && !!newStore?.token, created.body.errors?.[0]?.message);
const newMe = (await gql('admin-api', '{ me { channels { code permissions } } }', { bearer: newMerchant.token })).body.data?.me;
check(
    'the merchant owns the new store',
    newMe?.channels?.some(c => c.code === newStore?.code && c.permissions.includes('ManageStore')),
    storeCodes(newMe).join(','),
);
const newChannel = (await gql('admin-api', '{ activeChannel { defaultCurrencyCode } }', { token: newStore?.token, bearer: newMerchant.token })).body.data
    ?.activeChannel;
check("the new store's currency follows the locale", newChannel?.defaultCurrencyCode === 'CAD', newChannel?.defaultCurrencyCode);
check(
    "the new merchant is refused in another merchant's store",
    forbidden((await gql('admin-api', '{ products(options: { take: 1 }) { totalItems } }', { token: north.token, bearer: newMerchant.token })).body),
);
const platform = await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] });
check('a platform-admins member gets superadmin access', platform.result?.channels?.some(c => c.permissions.includes('SuperAdmin')));

const admin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
check('the Northside admin signs in', admin.result?.__typename === 'CurrentUser' && !!admin.token, admin.result?.authenticationError);
check('a store admin is not a superadmin', !admin.result?.channels?.some(c => c.permissions.includes('SuperAdmin')));
const adminQuery = (store, query) => gql('admin-api', query, { token: store?.token, bearer: admin.token });
const adminProducts = (await adminQuery(north, '{ products(options: { take: 100 }) { items { slug } } }')).body.data?.products?.items ?? [];
check('Northside admin sees only Northside products', adminProducts.length === 5, `${adminProducts.length} products`);
const adminCustomers = (await adminQuery(north, `{ customers(options: { filter: { emailAddress: { eq: "${email}" } } }) { items { id } } }`)).body.data?.customers?.items ?? [];
check(
    "Northside admin sees its account and guest records but not Summit's",
    adminCustomers.length === 2 && adminCustomers.some(c => c.id === northMe?.id) && adminCustomers.some(c => c.id === guestRecord) && !adminCustomers.some(c => c.id === summitMe?.id),
    adminCustomers.map(c => c.id).join(','),
);
check('Northside admin is refused in the Summit channel', forbidden((await adminQuery(summit, '{ products(options: { take: 1 }) { totalItems } }')).body));
check('Northside admin is refused in the default channel', forbidden((await adminQuery(undefined, '{ products(options: { take: 1 }) { totalItems } }')).body));

const channelList = (bearer, token) => gql('admin-api', '{ channels(options: { take: 100, sort: { id: ASC } }) { items { id code } totalItems } }', { token, bearer });
const platformChannels = (await channelList(platform.token)).body.data?.channels;
const summitId = platformChannels?.items?.find(c => c.code === 'summit')?.id;
check('a platform admin lists every store', (platformChannels?.items?.length ?? 0) >= 3 && !!summitId, `${platformChannels?.totalItems} channels`);
const northChannels = (await channelList(admin.token, north.token)).body.data?.channels;
check(
    'a store admin lists only their own stores',
    northChannels?.totalItems === 1 && northChannels.items.length === 1 && northChannels.items[0].code === 'northside',
    northChannels?.items?.map(c => c.code).join(','),
);
const foreignChannel = await gql('admin-api', `{ channel(id: "${summitId}") { code } }`, { token: north.token, bearer: admin.token });
check("another merchant's store is not visible by ID", foreignChannel.body.data?.channel === null, JSON.stringify(foreignChannel.body.data));
const newMerchantChannels = (await channelList(newMerchant.token, newStore?.token)).body.data?.channels;
check(
    'a new merchant lists only the store they created',
    newMerchantChannels?.totalItems === 1 && newMerchantChannels.items[0].code === newStore?.code,
    newMerchantChannels?.items?.map(c => c.code).join(','),
);
check('customer groups are refused to store admins', forbidden((await adminQuery(north, '{ customerGroups { totalItems } }')).body));
check('tags are refused to store admins', forbidden((await adminQuery(north, '{ tags { totalItems } }')).body));
const northCategories = (await adminQuery(north, '{ taxCategories { items { id name } } }')).body.data?.taxCategories?.items ?? [];
const allCategories = (await gql('admin-api', '{ taxCategories(options: { take: 500 }) { items { id } } }', { bearer: platform.token })).body.data?.taxCategories?.items ?? [];
const foreignCategory = allCategories.find(category => category.id !== northCategories[0]?.id);
check("a store admin sees only their store's tax category", northCategories.length === 1 && northCategories[0].name === 'Standard rate', JSON.stringify(northCategories));
check("another store's tax category is not visible by ID", (await adminQuery(north, `{ taxCategory(id: "${foreignCategory?.id}") { id } }`)).body.data?.taxCategory === null);
const northRates = (await adminQuery(north, '{ taxRates(options: { take: 500 }) { items { category { id } } } }')).body.data?.taxRates?.items ?? [];
check("a store admin sees only their store's tax rates", northRates.every(rate => rate.category.id === northCategories[0]?.id), `${northRates.length} rates`);
check(
    "Vendure's tax rate and category mutations are refused to store admins",
    forbidden((await adminQuery(north, `mutation { deleteTaxCategory(id: "${foreignCategory?.id}") { result } }`)).body) &&
        forbidden((await adminQuery(north, 'mutation { createTaxCategory(input: { name: "Mine" }) { id } }')).body),
);
check(
    "store details can't be changed in another merchant's store",
    forbidden((await adminQuery(summit, 'mutation { updateStoreProfile(input: { name: "Taken over" }) { name } }')).body),
);
check(
    "another merchant's team can't be read or changed",
    forbidden((await adminQuery(summit, '{ storeTeam { members { name } } }')).body) &&
        forbidden((await adminQuery(summit, 'mutation { inviteStoreMember(input: { emailAddress: "x@example.com", role: OWNER }) { id } }')).body),
);
const roles = (await gql('admin-api', '{ roles(options: { take: 200 }) { items { code permissions } } }', { bearer: platform.token })).body.data?.roles?.items ?? [];
const ownerRole = roles.find(r => r.code === 'northside-admin');
const staffRole = roles.find(r => r.code === 'northside-staff');
check(
    'seeded stores have owner and staff roles, aligned at startup',
    ownerRole?.permissions.includes('ManageStore') && !ownerRole.permissions.includes('ReadCustomerGroup') && staffRole && !staffRole.permissions.includes('ManageStore') && !staffRole.permissions.includes('UpdateShippingMethod'),
    `${ownerRole?.code} ${staffRole?.code}`,
);

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function attach(store, bearer, name, bytes) {
    const result = await uploadChatFile({ base, storeToken: store?.token, bearer, conversation: 'tenancy-check', name, bytes });
    return result.error ? { errors: [{ message: result.error }] } : { data: { attached: result.file } };
}
const attachedResult = await attach(north, admin.token, 'swatch.png', tinyPng);
const attached = attachedResult.data?.attached;
check('a store admin attaches a picture to a chat', !!attached?.id && attached.mimeType === 'image/png', attachedResult.errors?.[0]?.message);
const openFile = bearer => fetch(`${base}${attached?.url}`, { headers: { authorization: `Bearer ${bearer}` } });
const ownFile = await openFile(admin.token);
check(
    'the person who attached a chat file can open it',
    ownFile.status === 200 && ownFile.headers.get('content-type') === 'image/png' && ownFile.headers.get('x-content-type-options') === 'nosniff',
    `${ownFile.status} ${ownFile.headers.get('content-type')}`,
);
check("another merchant can't open someone else's chat file", (await openFile(newMerchant.token)).status === 404);
const foreignSave = await gql('admin-api', `mutation { saveAssistantFileAsAsset(id: "${attached?.id}") { id } }`, { token: newStore?.token, bearer: newMerchant.token });
check("another merchant can't add someone else's chat file to their store", !!foreignSave.body.errors?.length && !foreignSave.body.data?.saveAssistantFileAsAsset);
const foreignEdit = await gql(
    'admin-api',
    `mutation { editPicture(source: { fileId: "${attached?.id}" }, edit: UPSCALE, conversation: "tenancy-check") { file { id } } }`,
    { token: newStore?.token, bearer: newMerchant.token },
);
check("another merchant can't edit someone else's chat file into a picture", /No file/.test(foreignEdit.body.errors?.[0]?.message ?? ''), foreignEdit.body.errors?.[0]?.message);
const pictureUpload = new FormData();
pictureUpload.set('operations', JSON.stringify({ query: 'mutation($input: [CreateAssetInput!]!) { createAssets(input: $input) { ... on Asset { id } } }', variables: { input: [{ file: null }] } }));
pictureUpload.set('map', JSON.stringify({ 0: ['variables.input.0.file'] }));
pictureUpload.set('0', new Blob([tinyPng], { type: 'image/png' }), `tenancy-${stamp}.png`);
const northAsset = (
    await (
        await fetch(`${base}/admin-api`, {
            method: 'POST',
            headers: { 'apollo-require-preflight': 'true', authorization: `Bearer ${admin.token}`, 'vendure-token': north.token },
            body: pictureUpload,
        })
    ).json()
).data?.createAssets?.[0]?.id;
const foreignAsset = await gql(
    'admin-api',
    `mutation { editPicture(source: { assetId: "${northAsset}" }, edit: UPSCALE, conversation: "tenancy-check") { file { id } } }`,
    { token: newStore?.token, bearer: newMerchant.token },
);
check("a store's picture can't be edited from another store", !!northAsset && /No asset/.test(foreignAsset.body.errors?.[0]?.message ?? ''), foreignAsset.body.errors?.[0]?.message);
if (northAsset) await adminQuery(north, `mutation { deleteAsset(input: { assetId: "${northAsset}", force: true }) { result } }`);
const disguised = await attach(north, admin.token, 'not-a-picture.png', Buffer.from('<html>hello</html>'));
check('a file that only claims to be a picture is refused', !!disguised.errors?.length && !disguised.data?.attached);
check('chat files are refused outside a store', !!(await attach(undefined, admin.token, 'swatch.png', tinyPng)).errors?.length);

const design = (await adminQuery(north, 'mutation { createArtifact(name: "Tenancy check") { id } }')).body.data?.createArtifact;
check('a store admin starts a design', !!design?.id);
const asNewMerchant = (store, query) => gql('admin-api', query, { token: store?.token, bearer: newMerchant.token });
const foreign = await asNewMerchant(newStore, `{ artifact(id: "${design?.id}") { id } }`);
check("another merchant can't find a store's design", !foreign.body.data?.artifact, JSON.stringify(foreign.body).slice(0, 200));
const foreignFile = await asNewMerchant(newStore, `{ artifact(id: "${design?.id}") { file(path: "package.json") } }`);
check("another merchant can't read a store's design code through their own store", !foreignFile.body.data?.artifact?.file);
check('another merchant is refused the design code in that store', forbidden((await asNewMerchant(north, `{ artifact(id: "${design?.id}") { file(path: "package.json") } }`)).body));

// One person in two stores: each store's designs stay in that store, whichever stores the person can open.
const second = (await gql('admin-api', `mutation { createStore(input: { name: "Verify two ${stamp}", locale: "en-CA" }) { id code token } }`, { bearer: newMerchant.token })).body.data?.createStore;
const secondDesign = (await asNewMerchant(second, 'mutation { createArtifact(name: "Second store only") { id } }')).body.data?.createArtifact;
const firstList = (await asNewMerchant(newStore, '{ artifacts { id } }')).body.data?.artifacts ?? [];
check("a person in two stores doesn't see the other store's designs in the list", !!secondDesign?.id && !firstList.some(item => item.id === secondDesign.id), JSON.stringify(firstList).slice(0, 120));
check("nor by its id", !(await asNewMerchant(newStore, `{ artifact(id: "${secondDesign?.id}") { id } }`)).body.data?.artifact);
const merchantAdminId = (await asNewMerchant(newStore, '{ activeAdministrator { id } }')).body.data?.activeAdministrator?.id;
const assistantSession = await fetch(`${base}/internal/assistant-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
    body: JSON.stringify({ session: newMerchant.token, actor: 'merchant-assistant', conversation: `admin:${merchantAdminId}:tenancy-${stamp}`, store: newStore?.token }),
}).then(res => res.json());
const assistantElsewhere = await gql('admin-api', `{ artifact(id: "${secondDesign?.id}") { id } }`, { token: second?.token, bearer: assistantSession.token });
check("the assistant of a chat in one store is refused the person's other store", forbidden(assistantElsewhere.body), JSON.stringify(assistantElsewhere.body).slice(0, 160));
const assistantHere = await gql('admin-api', '{ artifacts { id } }', { token: newStore?.token, bearer: assistantSession.token });
check("and works in its own store", Array.isArray(assistantHere.body.data?.artifacts), JSON.stringify(assistantHere.body).slice(0, 160));

// Messaging (the messaging service, through commerce's mount): each store's notifications, alerts and sent emails are
// its own, and a store admin never reaches another store's.
const MESSAGING = '{ notifications { totalItems } alertRules { id } emailDeliveries { totalItems } emailSending { sender { fromAddress } } }';
check('the Northside admin reads Northside messaging', Array.isArray((await adminQuery(north, MESSAGING)).body.data?.alertRules));
check("but not Summit's", forbidden((await adminQuery(summit, MESSAGING)).body));
const summitAdmin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@summit.test' });
// Stores made before messaging get their sending set up the first time they need it (seeded stores included).
let northSender;
let summitSender;
for (let attempt = 0; attempt < 40 && (!northSender || northSender === summitSender); attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 500));
    northSender = (await adminQuery(north, MESSAGING)).body.data?.emailSending?.sender?.fromAddress;
    summitSender = (await gql('admin-api', MESSAGING, { token: summit.token, bearer: summitAdmin.token })).body.data?.emailSending?.sender?.fromAddress;
}
check('each store sends from its own address', !!northSender && !!summitSender && northSender !== summitSender, `${northSender} vs ${summitSender}`);
const northAlert = (await adminQuery(north, MESSAGING)).body.data?.alertRules?.[0]?.id;
const crossDelete = await gql('admin-api', `mutation { deleteAlertRule(id: "${northAlert}") }`, { token: summit.token, bearer: summitAdmin.token });
check("a Northside alert id can't be changed from Summit", /No such alert/.test(crossDelete.body.errors?.[0]?.message ?? ''), crossDelete.body.errors?.[0]?.message);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll tenancy checks passed');
process.exit(failures ? 1 : 0);
