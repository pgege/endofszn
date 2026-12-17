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

async function exchange(body, key = process.env.COMMERCE_INTERNAL_KEY) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { 'x-internal-key': key } : {}) },
        body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
}

const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const lookup = async store => (await fetch(`${base}/api/commerce/storefront?store=${store}`)).json();
const north = await lookup('northside');
const summit = await lookup('summit');

const merchant = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const merchantBody = { session: merchant.token, actor: 'merchant-assistant', conversation: `admin:verify-${stamp}`, store: north.token };

check('the exchange refuses a caller without the internal key', (await exchange(merchantBody, '')).status === 401);
check('the exchange refuses a wrong internal key', (await exchange(merchantBody, 'not-the-key')).status === 401);

const first = await exchange(merchantBody);
const lifetime = Math.round((Date.parse(first.body.expiresAt) - Date.now()) / 60_000);
check('a merchant gets an assistant session for the selected store', first.status === 200 && !!first.body.token && first.body.store === 'northside', first.body.store);
check('the assistant session lasts 15 minutes', lifetime === 15, `${lifetime} minutes`);
check("the assistant session is not the person's own token", first.body.token !== merchant.token);
const meAsPerson = (await gql('admin-api', '{ me { id identifier } }', { bearer: merchant.token })).data?.me;
const meAsAssistant = (await gql('admin-api', '{ me { id identifier } }', { token: north.token, bearer: first.body.token })).data?.me;
check('the assistant acts as that person', !!meAsAssistant && meAsAssistant.id === meAsPerson?.id, meAsAssistant?.identifier);
const products = (await gql('admin-api', '{ products(options: { take: 100 }) { totalItems } }', { token: north.token, bearer: first.body.token })).data?.products;
check("the assistant sees what the person sees, in the person's store", products?.totalItems === 5, String(products?.totalItems));
check(
    "the assistant is refused in a store the person can't access",
    forbidden(await gql('admin-api', '{ products(options: { take: 1 }) { totalItems } }', { token: summit.token, bearer: first.body.token })),
);

const again = await exchange(merchantBody);
check('the same conversation reuses its assistant session', again.body.token === first.body.token);
const other = await exchange({ ...merchantBody, conversation: `admin:verify-${stamp}-2` });
check('another conversation gets its own assistant session', other.status === 200 && other.body.token !== first.body.token);
check('a store the person has no role in is refused', (await exchange({ ...merchantBody, store: summit.token })).status === 403);
check('the default channel is refused', (await exchange({ ...merchantBody, store: undefined })).status === 400);
check('an assistant session cannot start another one', (await exchange({ ...merchantBody, session: first.body.token })).status === 403);
check(
    'a merchant assistant session is refused by the Shop API',
    forbidden(await gql('shop-api', '{ activeCustomer { id } }', { token: north.token, bearer: first.body.token })),
);

const shopperEmail = `assistant-${stamp}@example.com`;
const shopper = await signInWithTestIssuer({ channelToken: north.token, email: shopperEmail });
check('a shopper session cannot get a merchant assistant', (await exchange({ ...merchantBody, session: shopper.token })).status === 403);
const shopBody = { session: shopper.token, actor: 'shopper-assistant', conversation: `northside:verify-${stamp}`, store: 'northside' };
const shop = await exchange(shopBody);
check('a shopper gets an assistant session in their store', shop.status === 200 && shop.body.store === 'northside');
check('a shopper assistant is refused in another store', (await exchange({ ...shopBody, store: 'summit' })).status === 403);
const shopperId = (await gql('shop-api', '{ activeCustomer { id } }', { token: north.token, bearer: shopper.token })).data?.activeCustomer?.id;
const assistantCustomer = (await gql('shop-api', '{ activeCustomer { id } }', { token: north.token, bearer: shop.body.token })).data?.activeCustomer?.id;
check('the shopper assistant acts as that shopper', !!assistantCustomer && assistantCustomer === shopperId);
check(
    'a shopper assistant session is refused by the Admin API',
    forbidden(await gql('admin-api', '{ products(options: { take: 1 }) { totalItems } }', { token: north.token, bearer: shop.body.token })),
);
const variant = (await gql('shop-api', '{ search(input: { take: 1, inStock: true }) { items { productVariantId } } }', { token: north.token })).data?.search
    ?.items?.[0]?.productVariantId;
await gql('shop-api', `mutation { addItemToOrder(productVariantId: "${variant}", quantity: 1) { __typename } }`, { token: north.token, bearer: shop.body.token });
const cart = (await gql('shop-api', '{ activeOrder { totalQuantity } }', { token: north.token, bearer: shopper.token })).data?.activeOrder;
check("the shopper assistant works on the shopper's own cart", cart?.totalQuantity === 1, String(cart?.totalQuantity));

execFileSync('psql', [
    process.env.COMMERCE_DATABASE_URL,
    '-qc',
    `UPDATE assistant_session SET "expiresAt" = "expiresAt" - interval '16 minutes' WHERE "conversation" = '${merchantBody.conversation}-2'`,
]);
check(
    'an expired assistant session is refused, whatever Vendure says',
    forbidden(await gql('admin-api', '{ me { id } }', { token: north.token, bearer: other.body.token })),
);

// A session lives while it is used: using it near its end moves the end out again, so a long run never loses it.
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qc', sql]);
const busyBody = { ...merchantBody, conversation: `${merchantBody.conversation}-busy` };
const busy = await exchange(busyBody);
psql(`UPDATE assistant_session SET "expiresAt" = "expiresAt" - interval '14 minutes 30 seconds' WHERE "conversation" = '${busyBody.conversation}'`);
const usedLate = (await gql('admin-api', '{ me { id } }', { token: north.token, bearer: busy.body.token })).data?.me;
const afterUse = await exchange(busyBody);
const left = Math.round((Date.parse(afterUse.body.expiresAt) - Date.now()) / 60_000);
check('a session used in its last minute keeps going for another 15 minutes', !!usedLate && afterUse.body.token === busy.body.token && left === 15, `${left} minutes left`);

// Another commerce task may keep a session going after this one saw it end; this one must look again, not refuse.
const staleBody = { ...merchantBody, conversation: `${merchantBody.conversation}-stale` };
const stale = await exchange(staleBody);
psql(`UPDATE assistant_session SET "expiresAt" = "expiresAt" - interval '16 minutes' WHERE "conversation" = '${staleBody.conversation}'`);
const refused = forbidden(await gql('admin-api', '{ me { id } }', { token: north.token, bearer: stale.body.token }));
psql(`UPDATE assistant_session SET "expiresAt" = "expiresAt" + interval '26 minutes' WHERE "conversation" = '${staleBody.conversation}'`);
const backAgain = (await gql('admin-api', '{ me { id } }', { token: north.token, bearer: stale.body.token })).data?.me;
check('a session kept going elsewhere is not refused from an old memory of it', refused && !!backAgain);

await gql('admin-api', 'mutation { logout { success } }', { bearer: merchant.token });
let ended = false;
for (let attempt = 0; attempt < 10 && !ended; attempt++) {
    ended = !(await gql('admin-api', '{ me { id } }', { token: north.token, bearer: first.body.token })).data?.me;
    if (!ended) await new Promise(resolve => setTimeout(resolve, 300));
}
check("signing out ends the person's assistant sessions", ended);

console.log(failures ? `${failures} assistant check(s) failed` : 'All assistant checks passed');
process.exit(failures ? 1 : 0);
