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
    return { body: await res.json(), authToken: res.headers.get('vendure-auth-token') };
}

const errorOf = body => body.errors?.[0]?.message ?? '';
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `checkout-owner-${stamp}@example.com`, givenName: 'Cora' });
const createStore = async name =>
    (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).body.data?.createStore;
const store = await createStore(`Checkout Co ${stamp % 10000}`);
const other = await createStore(`Other Co ${stamp % 10000}`);
const asOwner = (query, variables, target = store) => gql('admin-api', query, { token: target.token, bearer: owner.token, variables });

const FIELDS = 'phone company marketingOptIn marketingOptInLabel wallets paymentLayout discountCode orderNotes refundPolicyUrl privacyPolicyUrl termsUrl shippingPolicyUrl supportEmail supportPhone thankYouMessage';
const SETTINGS = `{ storeCheckoutSettings { ${FIELDS} } }`;
const UPDATE = `mutation($input: UpdateStoreCheckoutSettingsInput!) { updateStoreCheckoutSettings(input: $input) { ${FIELDS} } }`;

const defaults = (await asOwner(SETTINGS)).body.data?.storeCheckoutSettings;
check(
    'a new store starts with the default checkout',
    defaults?.phone === 'OPTIONAL' && defaults.company === 'HIDDEN' && defaults.marketingOptIn === true && defaults.wallets === true &&
        defaults.paymentLayout === 'TABS' && defaults.discountCode === 'COLLAPSED' && defaults.orderNotes === false && defaults.refundPolicyUrl === null,
    JSON.stringify(defaults),
);

const updated = (
    await asOwner(UPDATE, {
        input: {
            phone: 'REQUIRED',
            discountCode: 'OPEN',
            orderNotes: true,
            refundPolicyUrl: 'https://example.com/refunds',
            supportEmail: ' Help@Example.com ',
            thankYouMessage: 'Thanks for shopping small!',
        },
    })
).body.data?.updateStoreCheckoutSettings;
check(
    'the owner changes the checkout',
    updated?.phone === 'REQUIRED' && updated.discountCode === 'OPEN' && updated.orderNotes === true && updated.refundPolicyUrl === 'https://example.com/refunds' &&
        updated.supportEmail === 'help@example.com' && updated.thankYouMessage === 'Thanks for shopping small!' && updated.wallets === true,
    JSON.stringify(updated),
);
for (const [label, input, pattern] of [
    ['a link that is not a web address', { termsUrl: 'not a link' }, /full web address/],
    ['a link that is not http(s)', { termsUrl: 'ftp://example.com/terms' }, /full web address/],
    ['a support email that is not an email', { supportEmail: 'help-at-example' }, /email address/],
    ['a support phone with letters', { supportPhone: 'call us' }, /digits/],
    ['an empty marketing label', { marketingOptInLabel: '  ' }, /1 to 120/],
]) {
    check(`${label} is refused`, pattern.test(errorOf((await asOwner(UPDATE, { input })).body)));
}
const cleared = (await asOwner(UPDATE, { input: { refundPolicyUrl: '' } })).body.data?.updateStoreCheckoutSettings;
check('an empty link clears it', cleared?.refundPolicyUrl === null && cleared.phone === 'REQUIRED');

let logged;
for (let attempt = 0; attempt < 20 && !logged; attempt++) {
    const entries = (await asOwner('{ storeActivity(options: { take: 10, entity: "CheckoutSettings" }) { items { summary } } }')).body.data?.storeActivity?.items ?? [];
    logged = entries.find(entry => entry.summary.startsWith('Changed the checkout settings: phone field'));
    if (!logged) await wait(250);
}
check("checkout changes are in the store's activity log", logged?.summary === 'Changed the checkout settings: phone field, discount code field, order notes, refund policy link, support email, thank-you message', logged?.summary);
check("another store's checkout is untouched", (await asOwner(SETTINGS, undefined, other)).body.data?.storeCheckoutSettings?.phone === 'OPTIONAL');

await asOwner('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: `checkout-staff-${stamp}@example.com`, role: 'STAFF' } });
const staff = await signInWithTestIssuer({ api: 'admin-api', email: `checkout-staff-${stamp}@example.com`, givenName: 'Sam' });
const asStaff = (query, variables) => gql('admin-api', query, { token: store.token, bearer: staff.token, variables });
check("staff can't see the checkout settings", forbidden((await asStaff(SETTINGS)).body));
check("staff can't change them", forbidden((await asStaff(UPDATE, { input: { phone: 'HIDDEN' } })).body));

const STOREFRONT = `{ storefrontCheckout { settings { phone discountCode orderNotes supportEmail } country payment { publishableKey stripeAccountId canTakeCards cardMethodCode paymentMethodTypes testMethod { code name } } } }`;
const storefront = (await gql('shop-api', STOREFRONT, { token: store.token })).body.data?.storefrontCheckout;
check('the checkout page gets the settings', storefront?.settings?.phone === 'REQUIRED' && storefront.settings.discountCode === 'OPEN' && storefront.settings.supportEmail === 'help@example.com');
check('and the country the store sells from', storefront?.country === 'US', storefront?.country);
check(
    'a store that has not set up payments offers the test card in local development',
    storefront?.payment?.canTakeCards === false && storefront.payment.cardMethodCode === null && storefront.payment.testMethod?.code === `${store.code}-card-test` &&
        storefront.payment.stripeAccountId === null && JSON.stringify(storefront.payment.paymentMethodTypes) === '["card"]',
    JSON.stringify(storefront?.payment),
);

const product = (
    await asOwner('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', {
        input: { translations: [{ languageCode: 'en', name: `Mug ${stamp}`, slug: `mug-${stamp}`, description: '' }] },
    })
).body.data?.createProduct;
const variant = (
    await asOwner('mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }', {
        input: [{ productId: product?.id, sku: `MUG-${stamp}`, price: 2000, stockOnHand: 20, translations: [{ languageCode: 'en', name: 'Mug' }] }],
    })
).body.data?.createProductVariants?.[0]?.id;
let session;
const shop = async (query, variables) => {
    const result = await gql('shop-api', query, { token: store.token, bearer: session, variables });
    session = result.authToken ?? session;
    return result.body;
};
const code = (await shop(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 2) { ... on Order { code } } }`)).data?.addItemToOrder?.code;
const FIELDS_ON_ORDER = 'mutation($input: UpdateOrderInput!) { setOrderCustomFields(input: $input) { __typename ... on Order { customFields { checkoutEmail marketingOptIn shopperNote } } ... on ErrorResult { errorCode message } } }';
const typedEmail = `cora-${stamp}@example.com`;
const kept = (await shop(FIELDS_ON_ORDER, { input: { customFields: { checkoutEmail: typedEmail, marketingOptIn: true, shopperNote: 'Leave it at the door' } } })).data?.setOrderCustomFields;
check('the email typed at checkout stays with the cart', kept?.customFields?.checkoutEmail === typedEmail && kept.customFields.marketingOptIn === true && kept.customFields.shopperNote === 'Leave it at the door', JSON.stringify(kept ?? null));
check('keeping it creates no customer', psql(`SELECT count(*) FROM customer WHERE "emailAddress" = '${typedEmail}'`) === '0');
const longNote = await shop(FIELDS_ON_ORDER, { input: { customFields: { shopperNote: 'x'.repeat(501) } } });
check('a note over 500 characters is refused', /500 characters/.test(errorOf(longNote) || longNote.data?.setOrderCustomFields?.message || ''), errorOf(longNote));

const coupon = `SAVE10-${stamp % 100000}`;
const promotion = await asOwner(
    'mutation($input: CreatePromotionInput!) { createPromotion(input: $input) { __typename ... on Promotion { id } ... on ErrorResult { message } } }',
    {
        input: {
            enabled: true,
            couponCode: coupon,
            translations: [{ languageCode: 'en', name: '10% off' }],
            conditions: [],
            actions: [{ code: 'order_percentage_discount', arguments: [{ name: 'discount', value: '10' }] }],
        },
    },
);
check('the owner makes a discount code', promotion.body.data?.createPromotion?.__typename === 'Promotion', errorOf(promotion.body));
const APPLY = 'mutation($code: String!) { applyCouponCode(couponCode: $code) { __typename ... on Order { couponCodes discounts { description amount } totalWithTax } ... on ErrorResult { errorCode } } }';
const wrong = (await shop(APPLY, { code: 'NOPE' })).data?.applyCouponCode;
check('a code that does not exist is refused', wrong?.errorCode === 'COUPON_CODE_INVALID_ERROR', wrong?.errorCode);
const applied = (await shop(APPLY, { code: coupon })).data?.applyCouponCode;
check('a discount code applies to the cart', applied?.couponCodes?.includes(coupon) && applied.discounts?.length === 1 && applied.totalWithTax === 3600, JSON.stringify(applied));
const removed = (await shop('mutation($code: String!) { removeCouponCode(couponCode: $code) { couponCodes totalWithTax } }', { code: coupon })).data?.removeCouponCode;
check('and can be removed', removed?.couponCodes?.length === 0 && removed.totalWithTax === 4000, JSON.stringify(removed));
await shop(APPLY, { code: coupon });

await shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
    input: { fullName: 'Cora Shopper', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY', phoneNumber: '555 0101' },
});
const shippingId = (await shop('{ eligibleShippingMethods { id } }')).data?.eligibleShippingMethods?.[0]?.id;
await shop(`mutation { setOrderShippingMethod(shippingMethodId: ["${shippingId}"]) { __typename } }`);
await shop(`mutation { setCustomerForOrder(input: { emailAddress: "${typedEmail}", firstName: "Cora", lastName: "Shopper" }) { __typename } }`);
await shop('mutation { transitionOrderToState(state: "ArrangingPayment") { __typename } }');
const paid = (await shop(`mutation { addPaymentToOrder(input: { method: "${store.code}-card-test", metadata: {} }) { ... on Order { state } ... on ErrorResult { message } } }`)).data?.addPaymentToOrder;
check('the order is placed with the test card', paid?.state === 'PaymentSettled', JSON.stringify(paid));
const seen = (await asOwner(`{ orders(options: { filter: { code: { eq: "${code}" } } }) { items { couponCodes customFields { marketingOptIn shopperNote } } } }`)).body.data?.orders?.items?.[0];
check('the merchant sees the discount code, the note and the marketing choice', seen?.couponCodes?.includes(coupon) && seen.customFields?.marketingOptIn === true && seen.customFields?.shopperNote === 'Leave it at the door', JSON.stringify(seen));

console.log(failures ? `${failures} checkout check(s) failed` : 'All checkout checks passed');
process.exit(failures ? 1 : 0);
