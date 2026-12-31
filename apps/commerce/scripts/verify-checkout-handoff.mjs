#!/usr/bin/env node
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const checkoutOrigin = (process.env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4210').replace(/\/+$/, '');
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(api, query, { token, bearer, variables, headers = {} } = {}) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...headers },
        body: JSON.stringify({ query, variables }),
    });
    return { body: await res.json(), authToken: res.headers.get('vendure-auth-token') };
}

const errorOf = body => body.errors?.[0]?.message ?? '';

function session(store, headers = {}) {
    let bearer;
    const call = async (query, variables) => {
        const result = await gql('shop-api', query, { token: store.token, bearer, variables, headers });
        bearer = result.authToken ?? bearer;
        return result.body;
    };
    call.signIn = token => (bearer = token);
    return call;
}

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `handoff-owner-${stamp}@example.com`, givenName: 'Hana' });
const createStore = async name => (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).body.data?.createStore;
const store = await createStore(`Handoff Goods ${stamp % 10000}`);
const other = await createStore(`Handoff Other ${stamp % 10000}`);
const admin = (target, query, variables) => gql('admin-api', query, { token: target.token, bearer: owner.token, variables }).then(result => result.body);
const product = (await admin(store, 'mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', { input: { translations: [{ languageCode: 'en', name: 'Mug', slug: `mug-${stamp}`, description: '' }] } })).data?.createProduct;
const variant = (
    await admin(store, 'mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }', {
        input: [{ productId: product?.id, sku: `MUG-${stamp}`, price: 1800, stockOnHand: 20, translations: [{ languageCode: 'en', name: 'Mug' }] }],
    })
).data?.createProductVariants?.[0]?.id;
check('a store with something to sell', !!variant);

const LINK = 'mutation($returnUrl: String) { createCheckoutLink(returnUrl: $returnUrl) { url expiresAt } }';
const REDEEM = 'mutation($code: String!) { redeemCheckoutLink(code: $code) { page returnUrl preview } }';
const ORDERS_LINK = 'mutation($returnUrl: String) { createOrdersLink(returnUrl: $returnUrl) { url } }';
const ACTIVE = '{ activeOrder { code totalQuantity customer { emailAddress } } activeCustomer { emailAddress } }';
const codeOf = url => url?.split('/c/')[1];
const storeUrl = (await admin(store, '{ storefrontAddress }')).data?.storefrontAddress;
check("anyone in the store can read its address", typeof storeUrl === 'string' && storeUrl.includes(store.code), storeUrl);
const outsider = await signInWithTestIssuer({ api: 'admin-api', email: `handoff-outsider-${stamp}@example.com`, givenName: 'Otto' });
const peek = (await gql('admin-api', '{ storefrontAddress }', { token: store.token, bearer: outsider.token })).body;
check("someone outside the store can't read it", !peek.data?.storefrontAddress && /authori[sz]ed|forbidden|permission/i.test(errorOf(peek)), errorOf(peek));

const guest = session(store);
check("an empty cart can't be handed off", /empty/i.test(errorOf(await guest(LINK))));
await guest(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 2) { __typename } }`);
const guestCart = (await guest(ACTIVE)).data?.activeOrder;
const link = (await guest(LINK, { returnUrl: `${storeUrl}/products/mug-${stamp}` })).data?.createCheckoutLink;
check('the store gets a one-time link to the checkout host', link?.url.startsWith(`${checkoutOrigin}/${store.code}/c/`) && new Date(link.expiresAt) > new Date(), link?.url?.replace(/\/c\/.+$/, '/c/<code>'));

const checkout = session(store);
const redeemed = await checkout(REDEEM, { code: codeOf(link?.url) });
check('the checkout host redeems it, for checkout', redeemed.data?.redeemCheckoutLink?.preview === false && redeemed.data?.redeemCheckoutLink?.page === 'CHECKOUT', errorOf(redeemed));
check('it keeps a return address on the store', redeemed.data?.redeemCheckoutLink?.returnUrl === `${storeUrl}/products/mug-${stamp}`);
const handed = (await checkout(ACTIVE)).data?.activeOrder;
check('the checkout session has the same cart', handed?.code === guestCart?.code && handed?.totalQuantity === 2, `${handed?.code} vs ${guestCart?.code}`);
check('a link works only once', /expired|already/i.test(errorOf(await session(store)(REDEEM, { code: codeOf(link?.url) }))));

const elsewhere = (await guest(LINK, { returnUrl: 'https://evil.example/phish' })).data?.createCheckoutLink;
const foreign = await session(other)(REDEEM, { code: codeOf(elsewhere?.url) });
check("a link can't be redeemed in another store", /another store/i.test(errorOf(foreign)), errorOf(foreign));
const fromElsewhere = (await guest(LINK, { returnUrl: 'https://evil.example/phish' })).data?.createCheckoutLink;
const outside = (await session(store)(REDEEM, { code: codeOf(fromElsewhere?.url) })).data?.redeemCheckoutLink;
check('a return address off the store is dropped', outside?.returnUrl === null, JSON.stringify(outside));
check('a made-up code is refused', /expired|already/i.test(errorOf(await session(store)(REDEEM, { code: 'x'.repeat(32) }))));

const email = `handoff-shopper-${stamp}@example.com`;
const shopper = await signInWithTestIssuer({ channelToken: store.token, email, givenName: 'Sami' });
const signedIn = session(store);
signedIn.signIn(shopper.token);
await signedIn(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 1) { __typename } }`);
const shopperLink = (await signedIn(LINK)).data?.createCheckoutLink;
const shopperCheckout = session(store);
await shopperCheckout(REDEEM, { code: codeOf(shopperLink?.url) });
const shopperState = (await shopperCheckout(ACTIVE)).data;
check('a signed-in shopper arrives signed in, with their cart', shopperState?.activeCustomer?.emailAddress === email && shopperState?.activeOrder?.totalQuantity === 1, JSON.stringify(shopperState));

check("a guest can't get a link to orders (they find an order instead)", /sign in/i.test(errorOf(await session(store)(ORDERS_LINK))));
const ordersLink = (await signedIn(ORDERS_LINK, { returnUrl: `${storeUrl}/` })).data?.createOrdersLink;
check('a signed-in shopper gets a one-time link to their orders', ordersLink?.url.startsWith(`${checkoutOrigin}/${store.code}/c/`), ordersLink?.url?.replace(/\/c\/.+$/, '/c/<code>'));
const ordersHost = session(store);
const ordersRedeemed = (await ordersHost(REDEEM, { code: codeOf(ordersLink?.url) })).data?.redeemCheckoutLink;
check('it lands on their orders, with the way back to the store', ordersRedeemed?.page === 'ORDERS' && ordersRedeemed?.returnUrl === `${storeUrl}/`, JSON.stringify(ordersRedeemed));
const ordersState = (await ordersHost('{ activeCustomer { emailAddress orders { totalItems } } }')).data?.activeCustomer;
check('the checkout host is signed in as the shopper for their orders', ordersState?.emailAddress === email && typeof ordersState?.orders?.totalItems === 'number', JSON.stringify(ordersState));
check('an orders link works only once', /expired|already/i.test(errorOf(await session(store)(REDEEM, { code: codeOf(ordersLink?.url) }))));

// A design's preview calls the Shop API on the preview's own origin, so the browser's Referer names the preview.
const previewPage = `http://localhost:3106/api/agent/workspace/previews/${store.code}/${'a'.repeat(40)}/${'k'.repeat(32)}/products`;
const previewShop = session(store, { referer: previewPage });
await previewShop(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 1) { __typename } }`);
await new Promise(resolve => setTimeout(resolve, 400));
const previewLink = (await previewShop(LINK)).data?.createCheckoutLink;
const previewCheckout = session(store);
const previewRedeemed = (await previewCheckout(REDEEM, { code: codeOf(previewLink?.url) })).data?.redeemCheckoutLink;
check('a preview cart is handed off as a preview', previewRedeemed?.preview === true, JSON.stringify(previewRedeemed));
check('the checkout host sees the preview', (await previewCheckout('{ checkoutPreview }')).data?.checkoutPreview === true);
await previewCheckout('mutation($input: CreateCustomerInput!) { setCustomerForOrder(input: $input) { __typename } }', { input: { emailAddress: `preview-${stamp}@example.com`, firstName: 'Pre', lastName: 'View' } });
await previewCheckout('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
    input: { fullName: 'Pre View', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' },
});
const shipping = (await previewCheckout('{ eligibleShippingMethods { id } }')).data?.eligibleShippingMethods?.[0]?.id;
await previewCheckout(`mutation { setOrderShippingMethod(shippingMethodId: ["${shipping}"]) { __typename } }`);
const stopped = (await previewCheckout('mutation { transitionOrderToState(state: "ArrangingPayment") { __typename ... on OrderStateTransitionError { transitionError } } }')).data?.transitionOrderToState;
check('a preview checkout stops before payment on the checkout host too', /preview/i.test(stopped?.transitionError ?? ''), JSON.stringify(stopped));
check('a real cart is not a preview', (await checkout('{ checkoutPreview }')).data?.checkoutPreview === false);

const placed = session(store);
await placed(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 1) { __typename } }`);
await placed('mutation($input: CreateCustomerInput!) { setCustomerForOrder(input: $input) { __typename } }', { input: { emailAddress: `handoff-buyer-${stamp}@example.com`, firstName: 'Bea', lastName: 'Buyer' } });
await placed('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
    input: { fullName: 'Bea Buyer', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' },
});
const method = (await placed('{ eligibleShippingMethods { id } }')).data?.eligibleShippingMethods?.[0]?.id;
await placed(`mutation { setOrderShippingMethod(shippingMethodId: ["${method}"]) { __typename } }`);
await placed('mutation { transitionOrderToState(state: "ArrangingPayment") { __typename } }');
const order = (await placed(`mutation { addPaymentToOrder(input: { method: "${store.code}-card-test", metadata: {} }) { ... on Order { code } } }`)).data?.addPaymentToOrder;
const statusLink = (await placed('query($code: String!, $email: String!) { orderStatusLink(code: $code, emailAddress: $email) { code token } }', { code: order?.code, email: `handoff-buyer-${stamp}@example.com` })).data?.orderStatusLink;
check('an order can be placed and looked up', !!order?.code && !!statusLink?.token);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checkout hand-off checks passed');
process.exit(failures ? 1 : 0);
