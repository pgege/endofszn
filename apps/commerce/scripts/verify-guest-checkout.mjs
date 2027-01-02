#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { findEmail } from '../../../scripts/mailpit.mjs';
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
    return { body: await res.json(), authToken: res.headers.get('vendure-auth-token') };
}

const errorOf = body => body.errors?.[0]?.message ?? body.data?.[Object.keys(body.data ?? {})[0]]?.message ?? '';
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `guest-owner-${stamp}@example.com`, givenName: 'Gail' });
const createStore = async name =>
    (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).body.data?.createStore;
const storeA = await createStore(`Guest Goods ${stamp % 10000}`);
const storeB = await createStore(`Guest Gear ${stamp % 10000}`);
const admin = (store, query, variables) => gql('admin-api', query, { token: store.token, bearer: owner.token, variables });

async function variantIn(store) {
    const product = (
        await admin(store, 'mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', {
            input: { translations: [{ languageCode: 'en', name: `Tote ${store.code}`, slug: `tote-${store.code}`, description: '' }] },
        })
    ).body.data?.createProduct;
    return (
        await admin(store, 'mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }', {
            input: [{ productId: product?.id, sku: `TOTE-${store.code}`, price: 2500, stockOnHand: 50, translations: [{ languageCode: 'en', name: 'Tote' }] }],
        })
    ).body.data?.createProductVariants?.[0]?.id;
}
const variantA = await variantIn(storeA);
const variantB = await variantIn(storeB);
check('two stores with something to sell', !!variantA && !!variantB);
await admin(storeA, 'mutation { updateStoreBrand(input: { primary: "#1D4ED8" }) { primary } }');

function guestSession(store) {
    let session;
    return async (query, variables) => {
        const result = await gql('shop-api', query, { token: store.token, bearer: session, variables });
        session = result.authToken ?? session;
        return result.body;
    };
}
const ADDRESS = { fullName: 'Gwen Guest', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' };
const SET_CUSTOMER = `mutation($input: CreateCustomerInput!) { setCustomerForOrder(input: $input) { __typename ... on Order { code customer { id emailAddress firstName } } ... on ErrorResult { errorCode message } } }`;
async function cartFor(store, variant) {
    const shop = guestSession(store);
    const added = await shop(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 1) { __typename ... on Order { code } } }`);
    return { shop, added, code: added.data?.addItemToOrder?.code };
}
async function pay(store, shop) {
    await shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', { input: ADDRESS });
    const shippingId = (await shop('{ eligibleShippingMethods { id } }')).data?.eligibleShippingMethods?.[0]?.id;
    await shop(`mutation { setOrderShippingMethod(shippingMethodId: ["${shippingId}"]) { __typename } }`);
    await shop('mutation { transitionOrderToState(state: "ArrangingPayment") { __typename } }');
    return shop(`mutation { addPaymentToOrder(input: { method: "${store.code}-card-test", metadata: {} }) { ... on Order { code state orderPlacedAt } ... on ErrorResult { errorCode message } } }`);
}
const customersWith = emailAddress => psql(`SELECT id || ':' || coalesce("userId"::text, '-') || ':' || "customFieldsGuestcheckout" FROM customer WHERE "emailAddress" = '${emailAddress}' ORDER BY id`).split('\n').filter(Boolean);
const storesOf = id =>
    psql(`SELECT string_agg(ch.code, ',' ORDER BY ch.code) FROM customer_channels_channel cc JOIN channel ch ON ch.id = cc."channelId" WHERE cc."customerId" = ${Number(id)} AND ch.code <> '__default_channel__'`);

const guestEmail = `Gwen.Guest.${stamp}@Example.com`;
const normalized = guestEmail.toLowerCase();

const first = await cartFor(storeA, variantA);
check('a signed-out shopper adds to the cart', first.added.data?.addItemToOrder?.__typename === 'Order', errorOf(first.added));
check('the cart stays with their session', (await first.shop('{ activeOrder { totalQuantity } }')).data?.activeOrder?.totalQuantity === 1);
await first.shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', { input: ADDRESS });
check('a cart and an address create no customer', customersWith(normalized).length === 0);

const invalid = await first.shop(SET_CUSTOMER, { input: { emailAddress: 'not-an-email', firstName: 'G', lastName: 'U' } });
check('an email that is not an email is refused', invalid.data?.setCustomerForOrder?.errorCode === 'GUEST_CHECKOUT_ERROR', errorOf(invalid));
const set = await first.shop(SET_CUSTOMER, { input: { emailAddress: guestEmail, firstName: 'Gwen', lastName: 'Guest', phoneNumber: '555 0100' } });
check('the guest gives their email at checkout', set.data?.setCustomerForOrder?.customer?.emailAddress === normalized, errorOf(set));
const [guestRecord] = customersWith(normalized);
const guestId = guestRecord?.split(':')[0];
check('it makes one guest record, with no login', customersWith(normalized).length === 1 && guestRecord?.endsWith(':-:true'), guestRecord);
check('the guest record belongs to that store only', storesOf(guestId) === storeA.code, storesOf(guestId));

const placed = (await pay(storeA, first.shop)).data?.addPaymentToOrder;
check('the guest pays and the order is placed', placed?.state === 'PaymentSettled' && !!placed.orderPlacedAt, JSON.stringify(placed));
const orderCode = placed?.code;

const second = await cartFor(storeA, variantA);
const reused = await second.shop(SET_CUSTOMER, { input: { emailAddress: guestEmail.toUpperCase(), firstName: 'Gwen', lastName: 'Guest' } });
check(
    'another guest checkout with that email reuses the record',
    reused.data?.setCustomerForOrder?.customer?.id === guestId && customersWith(normalized).length === 1,
    reused.data?.setCustomerForOrder?.customer?.id,
);

const elsewhere = await cartFor(storeB, variantB);
const inStoreB = (await elsewhere.shop(SET_CUSTOMER, { input: { emailAddress: guestEmail, firstName: 'Gwen', lastName: 'Guest' } })).data?.setCustomerForOrder?.customer?.id;
check('the same email at another store gets its own record', !!inStoreB && inStoreB !== guestId && storesOf(inStoreB) === storeB.code, `${inStoreB}`);

const account = await signInWithTestIssuer({ channelToken: storeA.token, email: guestEmail, givenName: 'Gwen', familyName: 'Account' });
const asAccount = query => gql('shop-api', query, { token: storeA.token, bearer: account.token });
const accountCustomer = (await asAccount('{ activeCustomer { id orders { totalItems } } }')).body.data?.activeCustomer;
check('signing up makes a separate account record', !!accountCustomer && accountCustomer.id !== guestId && customersWith(normalized).length === 3, accountCustomer?.id);
check("the account doesn't include the guest's orders", accountCustomer?.orders?.totalItems === 0);
const withAccountEmail = await cartFor(storeA, variantA);
const guestAgain = (await withAccountEmail.shop(SET_CUSTOMER, { input: { emailAddress: guestEmail, firstName: 'Mallory', lastName: 'Other' } })).data?.setCustomerForOrder?.customer;
check("a guest checkout with an account's email stays on the guest record", guestAgain?.id === guestId, guestAgain?.id);
check("and doesn't change the account", (await asAccount('{ activeCustomer { firstName } }')).body.data?.activeCustomer?.firstName === 'Gwen');
await asAccount(`mutation { addItemToOrder(productVariantId: "${variantA}", quantity: 1) { __typename } }`);
const signedIn = (await gql('shop-api', SET_CUSTOMER, { token: storeA.token, bearer: account.token, variables: { input: { emailAddress: `x-${normalized}`, firstName: 'X', lastName: 'Y' } } })).body;
check('a signed-in shopper keeps their account on the order', signedIn.data?.setCustomerForOrder?.errorCode === 'ALREADY_LOGGED_IN_ERROR', errorOf(signedIn));

const ORDER_STATUS = 'query($code: String!, $token: String!) { orderStatus(code: $code, token: $token) { code customer { emailAddress } } }';
const LINK = 'query($code: String!, $emailAddress: String!) { orderStatusLink(code: $code, emailAddress: $emailAddress) { code token expiresAt } }';
const anonymous = (store, query, variables) => gql('shop-api', query, { token: store.token, variables });
check(
    'right after paying, the order page works without signing in',
    (await anonymous(storeA, '{ orderByCode(code: "' + orderCode + '") { code } }')).body.data?.orderByCode?.code === orderCode,
);
const link = (await anonymous(storeA, LINK, { code: orderCode, emailAddress: ` ${guestEmail.toUpperCase()} ` })).body.data?.orderStatusLink;
check('Find my order gives a link for the order number and email', link?.code === orderCode && !!link.token && new Date(link.expiresAt) > new Date(Date.now() + 29 * 86_400_000));
check('a different email finds nothing', (await anonymous(storeA, LINK, { code: orderCode, emailAddress: `someone-${stamp}@example.com` })).body.data?.orderStatusLink === null);
check(
    "another store doesn't find it",
    (await anonymous(storeB, LINK, { code: orderCode, emailAddress: guestEmail })).body.data?.orderStatusLink === null,
);
const viaLink = (await anonymous(storeA, ORDER_STATUS, { code: orderCode, token: link?.token })).body.data?.orderStatus;
check('the status link opens the order', viaLink?.code === orderCode && viaLink.customer?.emailAddress === normalized);
const tampered = `${link?.token?.slice(0, -2)}xx`;
check('a changed token is refused', (await anonymous(storeA, ORDER_STATUS, { code: orderCode, token: tampered })).body.data?.orderStatus === null);
check("the link doesn't work in another store", (await anonymous(storeB, ORDER_STATUS, { code: orderCode, token: link?.token })).body.data?.orderStatus === null);
const key = createHmac('sha256', process.env.VENDURE_COOKIE_SECRET ?? 'endofszn-local-cookie-secret').update('endofszn-order-status-link').digest();
const past = Math.floor(Date.now() / 1000) - 60;
const expired = `${past}.${createHmac('sha256', key).update(`${storeA.id}:${orderCode}:${past}`).digest('base64url')}`;
check('an expired link is refused', (await anonymous(storeA, ORDER_STATUS, { code: orderCode, token: expired })).body.data?.orderStatus === null);
const unplaced = second.code;
const cartLink = `${Math.floor(Date.now() / 1000) + 600}`;
const cartToken = `${cartLink}.${createHmac('sha256', key).update(`${storeA.id}:${unplaced}:${cartLink}`).digest('base64url')}`;
check("a link can't open a cart that wasn't placed", (await anonymous(storeA, ORDER_STATUS, { code: unplaced, token: cartToken })).body.data?.orderStatus === null);

// Sent by the messaging service (through commerce's outbox) and delivered locally to Mailpit.
const confirmation = await findEmail({ to: normalized, subject: orderCode });
check('the guest gets a confirmation email', confirmation?.to?.includes(normalized) && confirmation.subject === `Your ${`Guest Goods ${stamp % 10000}`} order ${orderCode} is confirmed`, confirmation?.subject);
const statusUrl = confirmation?.html?.match(/href="([^"]*\/orders\/[^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
check('with a link to the order on the checkout host', !!statusUrl && statusUrl.startsWith(`http://checkout.localhost:4210/${storeA.code}/orders/${orderCode}?token=`), statusUrl);
check("and no Vendure branding", !!confirmation && !/vendure/i.test(confirmation.html));
check("its button is in the store's brand colour", !!confirmation && /#1D4ED8/i.test(confirmation.html));
const emailToken = statusUrl ? new URL(statusUrl).searchParams.get('token') : null;
check("the email's link opens the order", (await anonymous(storeA, ORDER_STATUS, { code: orderCode, token: emailToken })).body.data?.orderStatus?.code === orderCode);

// Shipping it: the store picks the carrier and gives the tracking number; the shopper sees both and gets emails.
const handlers = (await admin(storeA, '{ fulfillmentHandlers { code args { name } } }')).body.data?.fulfillmentHandlers ?? [];
check('stores ship with one handler that asks for the carrier and tracking number', handlers.length === 1 && handlers[0].code === 'endofszn-shipment' && handlers[0].args.map(arg => arg.name).join(',') === 'carrier,trackingNumber', JSON.stringify(handlers));
const placedOrder = (await admin(storeA, `{ orders(options: { filter: { code: { eq: "${orderCode}" } } }) { items { id lines { id quantity } } } }`)).body.data?.orders?.items?.[0];
const FULFIL = `mutation($input: FulfillOrderInput!) { addFulfillmentToOrder(input: $input) { __typename ... on Fulfillment { id state carrier trackingNumber trackingUrl } ... on ErrorResult { errorCode message } } }`;
const fulfil = tracking =>
    admin(storeA, FULFIL, {
        input: {
            lines: placedOrder?.lines.map(line => ({ orderLineId: line.id, quantity: line.quantity })) ?? [],
            handler: { code: 'endofszn-shipment', arguments: [{ name: 'carrier', value: 'canada-post' }, { name: 'trackingNumber', value: tracking }] },
        },
    });
const trackingNumber = `${stamp}`.slice(-12).padStart(16, '7');
const canadaPost = `https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=${trackingNumber}`;
const fulfillment = (await fulfil(trackingNumber)).body.data?.addFulfillmentToOrder;
check('the store fulfils the order with Canada Post and a tracking number', fulfillment?.state === 'Pending' && fulfillment.carrier === 'Canada Post' && fulfillment.trackingUrl === canadaPost, JSON.stringify(fulfillment));
const SHIPMENTS = 'query($code: String!, $token: String!) { orderStatus(code: $code, token: $token) { state fulfillments { state carrier trackingNumber trackingUrl lines { quantity } } } }';
const moveTo = state => admin(storeA, `mutation { transitionFulfillmentToState(id: "${fulfillment?.id}", state: "${state}") { __typename ... on Fulfillment { state } ... on ErrorResult { message } } }`);
const shippedState = (await moveTo('Shipped')).body.data?.transitionFulfillmentToState?.state;
const shopperView = (await anonymous(storeA, SHIPMENTS, { code: orderCode, token: emailToken })).body.data?.orderStatus;
check(
    'the shopper’s order page sees the shipment: carrier, number and tracking link',
    shippedState === 'Shipped' && shopperView?.state === 'Shipped' && shopperView.fulfillments?.[0]?.carrier === 'Canada Post' && shopperView.fulfillments[0].trackingNumber === trackingNumber && shopperView.fulfillments[0].trackingUrl === canadaPost,
    JSON.stringify(shopperView),
);
const shippedEmail = await findEmail({ to: normalized, subject: 'is on its way' });
check('the shopper gets a shipped email', shippedEmail?.subject === `Your Guest Goods ${stamp % 10000} order ${orderCode} is on its way`, shippedEmail?.subject);
check('with the carrier, the tracking number and a button to track it', !!shippedEmail && shippedEmail.html.includes(trackingNumber) && shippedEmail.html.includes('Canada Post') && shippedEmail.html.includes(`href="${canadaPost}"`) && /Track your parcel/.test(shippedEmail.text));
await moveTo('Delivered');
const deliveredEmail = await findEmail({ to: normalized, subject: 'was delivered' });
check('and a delivered email when it arrives', deliveredEmail?.subject === `Your Guest Goods ${stamp % 10000} order ${orderCode} was delivered`, deliveredEmail?.subject);

const limited = await cartFor(storeA, variantA);
let refused;
for (let attempt = 0; attempt < 12 && !refused; attempt++) {
    const result = await limited.shop(SET_CUSTOMER, { input: { emailAddress: `limit-${attempt}-${stamp}@example.com`, firstName: 'L', lastName: 'Imit' } });
    refused = result.errors?.find(error => error.extensions?.code === 'TOO_MANY_REQUESTS') ? attempt + 1 : undefined;
}
check('guest details can be sent 10 times per session every 10 minutes', refused === 11, `refused on attempt ${refused}`);

const abandonedEmail = `abandoned-${stamp}@example.com`;
const abandoned = await cartFor(storeA, variantA);
await abandoned.shop(SET_CUSTOMER, { input: { emailAddress: abandonedEmail, firstName: 'Abe', lastName: 'Andoned' } });
const added = (
    await admin(storeA, 'mutation($input: CreateCustomerInput!) { createCustomer(input: $input) { __typename ... on Customer { id } } }', {
        input: { emailAddress: `added-${stamp}@example.com`, firstName: 'Added', lastName: 'ByMerchant' },
    })
).body.data?.createCustomer?.id;
psql(
    `UPDATE "order" SET "updatedAt" = "updatedAt" - interval '31 days' WHERE code IN ('${abandoned.code}', '${orderCode}'); ` +
        `UPDATE customer SET "createdAt" = "createdAt" - interval '31 days' WHERE "emailAddress" IN ('${abandonedEmail}', '${normalized}', 'added-${stamp}@example.com')`,
);
const platform = await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] });
const ran = await gql('admin-api', 'mutation { runScheduledTask(id: "endofszn-remove-abandoned-checkouts") { success } }', { bearer: platform.token });
check('a platform admin can run the cleanup now', ran.body.data?.runScheduledTask?.success === true, errorOf(ran.body));
let cartGone = false;
for (let attempt = 0; attempt < 120 && !cartGone; attempt++) {
    cartGone = psql(`SELECT count(*) FROM "order" WHERE code = '${abandoned.code}'`) === '0';
    if (!cartGone) await wait(500);
}
check('a cart left for 30 days is removed', cartGone);
check('its guest record, with no order left, is removed', customersWith(abandonedEmail).length === 0);
check('a guest record with a placed order is kept', customersWith(normalized).some(row => row.startsWith(`${guestId}:`)));
check('a placed order is kept', psql(`SELECT count(*) FROM "order" WHERE code = '${orderCode}'`) === '1');
check("a customer the merchant added isn't removed", !!added && psql(`SELECT count(*) FROM customer WHERE id = ${Number(added)}`) === '1');

console.log(failures ? `${failures} guest checkout check(s) failed` : 'All guest checkout checks passed');
process.exit(failures ? 1 : 0);
