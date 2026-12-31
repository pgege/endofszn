#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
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

const errorOf = body => body.errors?.[0]?.message ?? '';
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `pay-owner-${stamp}@example.com`, givenName: 'Pia' });
const store = (
    await gql('admin-api', 'mutation { createStore(input: { name: "Pia Prints", locale: "en-US" }) { id code token } }', { bearer: owner.token })
).data?.createStore;
const asOwner = (query, variables) => gql('admin-api', query, { token: store?.token, bearer: owner.token, variables });

const PAYMENTS = '{ storePayments { configured status canTakeCards canReceivePayouts requirementsDue publishableKey platformFee { enabled percentBps fixedMinor } } }';
const payments = async () => (await asOwner(PAYMENTS)).data?.storePayments;
const first = await payments();
check(
    'a new store has not started payments, without a fee',
    first?.status === 'NOT_STARTED' && first.canTakeCards === false && first.platformFee?.enabled === false,
    `${first?.status} configured=${first?.configured}`,
);
if (!first?.configured) {
    check('without Stripe keys, setting up payments explains why', /aren't set up on EndofSzn yet/.test(errorOf(await asOwner('mutation { startStorePayments(businessType: INDIVIDUAL) { status } }'))));
}
check('an account session needs an account first', /Set up payments first/.test(errorOf(await asOwner('mutation { createStripeAccountSession { expiresAt } }'))));

await asOwner('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', {
    input: { emailAddress: `pay-staff-${stamp}@example.com`, role: 'STAFF' },
});
const staff = await signInWithTestIssuer({ api: 'admin-api', email: `pay-staff-${stamp}@example.com`, givenName: 'Sid' });
const asStaff = query => gql('admin-api', query, { token: store?.token, bearer: staff.token });
check('staff joined the store', staff.result?.channels?.some(c => c.code === store?.code));
check("staff can't see payments", forbidden(await asStaff(PAYMENTS)));
check("staff can't set up payments", forbidden(await asStaff('mutation { startStorePayments(businessType: INDIVIDUAL) { status } }')));
check("staff can't open Stripe's components", forbidden(await asStaff('mutation { createStripeAccountSession { expiresAt } }')));

const FEES = '{ platformFees { default { enabled percentBps fixedMinor } stores { storeId mode percentBps fixedMinor effective { enabled percentBps fixedMinor } } } }';
const SET_STORE = 'mutation($input: SetStorePlatformFeeInput!) { setStorePlatformFee(input: $input) { stores { storeId mode effective { enabled percentBps fixedMinor } } } }';
const SET_DEFAULT = 'mutation($input: PlatformFeeTermsInput!) { updatePlatformFeeDefault(input: $input) { default { enabled percentBps fixedMinor } } }';
check("an owner can't list platform fees", forbidden(await asOwner(FEES)));
check("an owner can't change their store's fee", forbidden(await asOwner(SET_STORE, { input: { storeId: store?.id, mode: 'OFF' } })));
check("an owner can't change the default fee", forbidden(await asOwner(SET_DEFAULT, { input: { enabled: true, percentBps: 0, fixedMinor: 0 } })));

const platform = await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] });
const asPlatform = (query, variables) => gql('admin-api', query, { bearer: platform.token, variables });
const fees = (await asPlatform(FEES)).data?.platformFees;
const original = fees?.default;
const listed = fees?.stores?.find(s => s.storeId === store?.id);
check('platform admins see every store, following the default', listed?.mode === 'DEFAULT', listed?.mode);

const custom = await asPlatform(SET_STORE, { input: { storeId: store?.id, mode: 'CUSTOM', percentBps: 250, fixedMinor: 30 } });
const customFee = custom.data?.setStorePlatformFee?.stores?.find(s => s.storeId === store?.id)?.effective;
check('a platform admin gives the store its own fee', customFee?.enabled && customFee.percentBps === 250 && customFee.fixedMinor === 30, errorOf(custom));
const seen = (await payments())?.platformFee;
check('the owner sees the fee, read-only', seen?.enabled && seen.percentBps === 250 && seen.fixedMinor === 30);
check('a fee above 30% is refused', /0 to 30%/.test(errorOf(await asPlatform(SET_STORE, { input: { storeId: store?.id, mode: 'CUSTOM', percentBps: 3500 } }))));
check("the default channel isn't a store", /no such store/.test(errorOf(await asPlatform(SET_STORE, { input: { storeId: '1', mode: 'OFF' } }))));

await asPlatform(SET_STORE, { input: { storeId: store?.id, mode: 'OFF' } });
check('a platform admin switches the fee off for the store', (await payments())?.platformFee?.enabled === false);
await asPlatform(SET_DEFAULT, { input: { enabled: true, percentBps: 100, fixedMinor: 0 } });
check('a store set to no fee ignores the default', (await payments())?.platformFee?.enabled === false);
await asPlatform(SET_STORE, { input: { storeId: store?.id, mode: 'DEFAULT' } });
const following = (await payments())?.platformFee;
check('a store following the default gets it', following?.enabled && following.percentBps === 100, JSON.stringify(following));
await asPlatform(SET_DEFAULT, { input: original ?? { enabled: false, percentBps: 0, fixedMinor: 0 } });

const activity = (await asOwner('{ storeActivity(options: { take: 20, entity: "PlatformFee" }) { items { who summary } } }')).data?.storeActivity?.items ?? [];
check(
    "fee changes are in the store's activity log",
    activity.some(entry => entry.summary === 'Platform fee: no fee → 2.5% + 0.30'),
    activity.map(entry => entry.summary).join(' | '),
);

const product = (
    await asOwner('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', {
        input: { translations: [{ languageCode: 'en', name: `Print ${stamp}`, slug: `print-${stamp}`, description: '' }] },
    })
).data?.createProduct;
const variant = (
    await asOwner('mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }', {
        input: [{ productId: product?.id, sku: `PRINT-${stamp}`, price: 4000, stockOnHand: 10, translations: [{ languageCode: 'en', name: 'Print' }] }],
    })
).data?.createProductVariants?.[0];

const shopper = await signInWithTestIssuer({ channelToken: store?.token, email: `pay-shopper-${stamp}@example.com` });
const shop = (query, variables) => gql('shop-api', query, { token: store?.token, bearer: shopper.token, variables });
await shop(`mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 1) { __typename } }`);
await shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
    input: { fullName: 'Pat Shopper', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' },
});
const shippingId = (await shop('{ eligibleShippingMethods { id } }')).data?.eligibleShippingMethods?.[0]?.id;
await shop(`mutation { setOrderShippingMethod(shippingMethodId: ["${shippingId}"]) { __typename } }`);
const arranging = await shop('mutation { transitionOrderToState(state: "ArrangingPayment") { ... on Order { code state totalWithTax currencyCode } } }');
const order = arranging.data?.transitionOrderToState;
check('the shopper reaches payment', order?.state === 'ArrangingPayment', errorOf(arranging));

const methods = (await shop('{ eligiblePaymentMethods { code isEligible eligibilityMessage } }')).data?.eligiblePaymentMethods ?? [];
const card = methods.find(m => m.code === `${store?.code}-card`);
check("the card method can't be chosen until the store is ready", card?.isEligible === false && /can't take card payments yet/.test(card.eligibilityMessage ?? ''));
check('the test card is offered in local development', methods.some(m => m.code === `${store?.code}-card-test` && m.isEligible));
const START = 'mutation($total: Money!) { createStripePaymentIntent(expectedTotal: $total) { intent { clientSecret } paidOrderCode } }';
const notReady = await shop(START, { total: order?.totalWithTax });
check("a card payment can't be prepared yet", notReady.data?.createStripePaymentIntent === null && !notReady.errors, JSON.stringify(notReady));
const stale = await shop(START, { total: (order?.totalWithTax ?? 0) - 100 });
check("a payment isn't made for a total the shopper didn't see", /Your total is now/.test(errorOf(stale)), errorOf(stale));
const notOwned = await gql('shop-api', START, { token: store?.token, variables: { total: order?.totalWithTax } });
check('a session without the order has nothing to pay for', /nothing in the cart/.test(errorOf(notOwned)), errorOf(notOwned));

const connectSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET || 'whsec_endofszn_local_only';
const eventsSecret = process.env.STRIPE_EVENTS_WEBHOOK_SECRET || 'whsec_endofszn_local_only';
const sign = (payload, secret) => {
    const t = Math.floor(Date.now() / 1000);
    return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;
};
const post = async (path, body, secret, signature) => {
    const payload = JSON.stringify(body);
    const res = await fetch(`${base}/api/commerce/payments/stripe/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': signature ?? sign(payload, secret) },
        body: payload,
    });
    return res.status;
};
const accountId = `acct_verify${stamp}`;
const intentId = `pi_verify${stamp}`;
const stripeEvent = (id, type, object, account = accountId) => ({ id, object: 'event', type, account, api_version: '2026-09-30.endive', created: Math.floor(Date.now() / 1000), livemode: false, data: { object } });
const succeeded = { id: intentId, object: 'payment_intent', amount: order?.totalWithTax, currency: 'usd', status: 'succeeded', metadata: { order_code: order?.code } };

check('an unsigned webhook is refused', (await post('connect-webhook', stripeEvent(`evt_a${stamp}`, 'payment_intent.succeeded', succeeded), null, 'none')) === 400);
check('a webhook signed with another secret is refused', (await post('connect-webhook', stripeEvent(`evt_b${stamp}`, 'payment_intent.succeeded', succeeded), 'whsec_wrong')) === 400);
check('a thin event signed with another secret is refused', (await post('events', { id: `evt_c${stamp}`, object: 'v2.core.event', type: 'v2.core.account.updated' }, 'whsec_wrong')) === 400);
const thin = { id: `evt_t${stamp}`, object: 'v2.core.event', type: 'v2.core.account[requirements].updated', related_object: { id: `acct_unknown${stamp}`, type: 'v2.core.account', url: '' } };
check("a thin event about an account EndofSzn doesn't know is accepted", (await post('events', thin, eventsSecret)) === 200);

psql(
    `INSERT INTO store_payment_account ("channelId", "stripeAccountId", "cardPayments", "payouts", "requirementsDue", "syncedAt") VALUES (${Number(store?.id)}, '${accountId}', 'active', 'active', 0, now() + interval '1 day'); ` +
        `UPDATE "order" SET "customFieldsStripepaymentintentid" = '${intentId}' WHERE code = '${order?.code}'; ` +
        // What createStripePaymentIntent records for each card payment (it can't reach Stripe for this made-up account).
        `INSERT INTO card_payment_intent ("intentId", "orderId", "orderCode", "channelId", "stripeAccountId", amount, currency, status) ` +
        `SELECT '${intentId}', id, code, ${Number(store?.id)}, '${accountId}', ${Number(order?.totalWithTax)}, 'usd', 'requires_payment_method' FROM "order" WHERE code = '${order?.code}'`,
);
const ready = (await shop('{ eligiblePaymentMethods { code isEligible } }')).data?.eligiblePaymentMethods?.find(m => m.code === `${store?.code}-card`);
check('the card method can be chosen once the store is ready', ready?.isEligible === true);
check('the owner sees the store taking cards', (await payments())?.status === 'LIVE');

const ORDER = `{ orders(options: { filter: { code: { eq: "${order?.code}" } } }) { items { state payments { state transactionId amount } } } }`;
const paidOrder = async () => (await asOwner(ORDER)).data?.orders?.items?.[0];
const elsewhere = await post('connect-webhook', stripeEvent(`evt_x${stamp}`, 'payment_intent.succeeded', succeeded, `acct_other${stamp}`), connectSecret);
check("another account's event doesn't touch the order", elsewhere === 200 && (await paidOrder())?.state === 'ArrangingPayment');
const delivered = await post('connect-webhook', stripeEvent(`evt_1${stamp}`, 'payment_intent.succeeded', succeeded), connectSecret);
const settled = await paidOrder();
check(
    "a signed payment_intent.succeeded pays the order when the shopper didn't come back",
    delivered === 200 && settled?.state === 'PaymentSettled' && settled.payments?.length === 1 && settled.payments[0].state === 'Settled',
    `${delivered} ${settled?.state} ${JSON.stringify(settled?.payments)}`,
);
await post('connect-webhook', stripeEvent(`evt_1${stamp}`, 'payment_intent.succeeded', succeeded), connectSecret);
await post('connect-webhook', stripeEvent(`evt_2${stamp}`, 'payment_intent.succeeded', succeeded), connectSecret);
check('a repeated or second event for the payment adds nothing', (await paidOrder())?.payments?.length === 1);
check('the event is recorded once', psql(`SELECT count(*) FROM stripe_event WHERE "eventId" = 'evt_1${stamp}'`) === '1');
const late = await shop('mutation($m: JSON!) { addPaymentToOrder(input: { method: "card", metadata: $m }) { ... on ErrorResult { errorCode } } }', {
    m: { paymentIntentId: intentId },
});
check("the storefront's late payment is refused, not doubled", !!late.data?.addPaymentToOrder?.errorCode && (await paidOrder())?.payments?.length === 1, late.data?.addPaymentToOrder?.errorCode);
const COMPLETE = 'mutation($id: String!) { completeCardPayment(paymentIntentId: $id) { placed orderCode message } }';
const again = (await shop(COMPLETE, { id: intentId })).data?.completeCardPayment;
check("the browser's report after the webhook finds the order placed, once", again?.placed === true && again.orderCode === order?.code && (await paidOrder())?.payments?.length === 1, JSON.stringify(again));
check('the payment is on record as recorded', psql(`SELECT status FROM card_payment_intent WHERE "intentId" = '${intentId}'`) === 'recorded');
const stranger = await signInWithTestIssuer({ channelToken: store?.token, email: `pay-stranger-${stamp}@example.com` });
await gql('shop-api', `mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 1) { __typename } }`, { token: store?.token, bearer: stranger.token });
const theirs = await gql('shop-api', COMPLETE, { token: store?.token, bearer: stranger.token, variables: { id: intentId } });
check("another shopper can't report someone else's payment", /different order/.test(errorOf(theirs)), errorOf(theirs));

// A change to an order that's waiting for payment reopens it first, so no payment is made for an old total.
await shop(`mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 1) { __typename } }`);
await shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
    input: { fullName: 'Pat Shopper', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' },
});
await shop(`mutation { setOrderShippingMethod(shippingMethodId: ["${shippingId}"]) { __typename } }`);
const second = (await shop('mutation { transitionOrderToState(state: "ArrangingPayment") { ... on Order { code state } } }')).data?.transitionOrderToState;
const changed = (await shop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { ... on Order { state } } }', {
    input: { fullName: 'Pat Shopper', streetLine1: '2 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' },
})).data?.setOrderShippingAddress;
check('changing the address of an order waiting for payment opens it again', second?.state === 'ArrangingPayment' && changed?.state === 'AddingItems', `${second?.state} -> ${changed?.state}`);
await shop('mutation { transitionOrderToState(state: "ArrangingPayment") { __typename } }');
const reopened = (await shop('mutation { reopenCheckout { code state } }')).data?.reopenCheckout;
check('reopenCheckout opens an order waiting for payment', reopened?.state === 'AddingItems' && reopened.code === second?.code, JSON.stringify(reopened));

const dispute = { id: `dp_verify${stamp}`, object: 'dispute', amount: order?.totalWithTax, currency: 'usd', reason: 'product_not_received', status: 'needs_response', payment_intent: intentId, evidence_details: { due_by: Math.floor(Date.now() / 1000) + 7 * 86_400 } };
await post('connect-webhook', stripeEvent(`evt_d${stamp}`, 'charge.dispute.created', dispute), connectSecret);
let disputeEntry;
for (let attempt = 0; attempt < 20 && !disputeEntry; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    const noted = (await asOwner('{ storeActivity(options: { take: 10, entity: "Order" }) { items { who summary } } }')).data?.storeActivity?.items ?? [];
    disputeEntry = noted.find(entry => entry.summary.includes('opened a dispute'));
}
check(
    'a dispute adds an order note and an activity entry',
    !!disputeEntry && disputeEntry.summary.startsWith(`Added a note to order #${order?.code}: The shopper's bank opened a dispute for`) && disputeEntry.who === 'EndofSzn',
    disputeEntry?.summary,
);

const refund = await asOwner(
    'mutation($input: RefundOrderInput!) { refundOrder(input: $input) { ... on Refund { state metadata } ... on ErrorResult { errorCode message } } }',
    { input: { lines: [], paymentId: (await asOwner(`{ orders(options: { filter: { code: { eq: "${order?.code}" } } }) { items { payments { id } } } }`)).data?.orders?.items?.[0]?.payments?.[0]?.id, amount: 1000, reason: 'Verify' } },
);
if (!first?.configured) {
    check('without Stripe keys, a refund fails without changing the order', refund.data?.refundOrder?.state === 'Failed' && (await paidOrder())?.state === 'PaymentSettled', JSON.stringify(refund.data?.refundOrder ?? refund.errors));
}
const refundId = `re_verify${stamp}`;
psql(`UPDATE refund SET state = 'Pending', "transactionId" = '${refundId}' WHERE "paymentId" = (SELECT id FROM payment WHERE "transactionId" = '${intentId}')`);
await post('connect-webhook', stripeEvent(`evt_r${stamp}`, 'refund.updated', { id: refundId, object: 'refund', amount: 1000, currency: 'usd', status: 'succeeded', payment_intent: intentId }), connectSecret);
check('a refund Stripe completes is settled on the order', psql(`SELECT state FROM refund WHERE "transactionId" = '${refundId}'`) === 'Settled');

// A refund Stripe couldn't be reached for: listed for a person, and settled by Stripe's event when it arrived after all.
const PROBLEMS = 'query($id: ID!) { cardPaymentProblems(orderId: $id) { unsentRefunds { id total } chargedPayments { paymentIntentId amount } } }';
const orderIdOf = async code => (await asOwner(`{ orders(options: { filter: { code: { eq: "${code}" } } }) { items { id } } }`)).data?.orders?.items?.[0]?.id;
const paidId = await orderIdOf(order?.code);
const paymentId = psql(`SELECT id FROM payment WHERE "transactionId" = '${intentId}'`);
const refundKey = `refund:verify${stamp}`;
psql(
    `INSERT INTO refund ("createdAt", "updatedAt", method, reason, state, items, shipping, adjustment, total, "paymentId", metadata) ` +
        `VALUES (now(), now(), 'card', 'Verify', 'Pending', 0, 0, 0, 500, ${paymentId}, '{"refundKey":"${refundKey}","unsent":true,"error":"Stripe could not be reached"}')`,
);
const unsent = (await asOwner(PROBLEMS, { id: paidId })).data?.cardPaymentProblems;
check('a refund Stripe could not be reached for is listed for a person', unsent?.unsentRefunds?.length === 1 && unsent.unsentRefunds[0].total === 500, JSON.stringify(unsent));
const lateId = `re_late${stamp}`;
await post('connect-webhook', stripeEvent(`evt_rl${stamp}`, 'refund.created', { id: lateId, object: 'refund', amount: 500, currency: 'usd', status: 'succeeded', payment_intent: intentId, metadata: { refund_key: refundKey } }), connectSecret);
check(
    "Stripe's event for it (matched by its key) settles it, so it's never sent again",
    psql(`SELECT state FROM refund WHERE "transactionId" = '${lateId}'`) === 'Settled' && (await asOwner(PROBLEMS, { id: paidId })).data?.cardPaymentProblems?.unsentRefunds?.length === 0,
);

// A payment charged for an order that can't take it (here, cancelled): never refunded automatically, but flagged.
const cancelledId = await orderIdOf(second?.code);
await asOwner('mutation($input: CancelOrderInput!) { cancelOrder(input: $input) { __typename } }', { input: { orderId: cancelledId, reason: 'Verify' } });
const strayId = `pi_stray${stamp}`;
psql(
    `INSERT INTO card_payment_intent ("intentId", "orderId", "orderCode", "channelId", "stripeAccountId", amount, currency, status) ` +
        `VALUES ('${strayId}', ${Number(cancelledId)}, '${second?.code}', ${Number(store?.id)}, '${accountId}', 4200, 'usd', 'requires_capture')`,
);
const stray = { id: strayId, object: 'payment_intent', amount: 4200, currency: 'usd', status: 'succeeded', metadata: { order_code: second?.code } };
await post('connect-webhook', stripeEvent(`evt_s1${stamp}`, 'payment_intent.succeeded', stray), connectSecret);
await post('connect-webhook', stripeEvent(`evt_s2${stamp}`, 'payment_intent.succeeded', stray), connectSecret);
check('a charged payment that can\'t be placed is left for a person, not refunded', psql(`SELECT status FROM card_payment_intent WHERE "intentId" = '${strayId}'`) === 'needs_attention');
check(
    'it is noted on the order once, and the owners are alerted once',
    psql(`SELECT count(*) FROM history_entry WHERE "orderId" = ${Number(cancelledId)} AND data::text LIKE '%${strayId}%'`) === '1' &&
        psql(`SELECT count(*) FROM messaging_outbox WHERE type = 'payment.attention' AND envelope LIKE '%${strayId}%'`) === '1',
);
const flagged = (await asOwner(PROBLEMS, { id: cancelledId })).data?.cardPaymentProblems;
check('it is listed on the order for a person to refund', flagged?.chargedPayments?.[0]?.paymentIntentId === strayId && flagged.chargedPayments[0].amount === 4200, JSON.stringify(flagged));
const refused = await asOwner('mutation($o: ID!, $p: String!) { refundChargedCardPayment(orderId: $o, paymentIntentId: $p) { chargedPayments { paymentIntentId } } }', { o: cancelledId, p: strayId });
check(
    "refunding it when Stripe refuses leaves it waiting, nothing marked refunded",
    /Stripe couldn't refund/.test(errorOf(refused)) && psql(`SELECT status FROM card_payment_intent WHERE "intentId" = '${strayId}'`) === 'needs_attention',
    errorOf(refused),
);

// Card testing: declined cards (Stripe's payment_failed) are counted; past the limit a new payment needs the human check,
// or, with no check set up, waits. A fresh cart, since the second order was cancelled above.
const fresh = (await shop(`mutation { addItemToOrder(productVariantId: "${variant?.id}", quantity: 1) { ... on Order { code } } }`)).data?.addItemToOrder;
const openId = await orderIdOf(fresh?.code);
const testedId = `pi_tested${stamp}`;
psql(
    `INSERT INTO card_payment_intent ("intentId", "orderId", "orderCode", "channelId", "stripeAccountId", amount, currency, status) ` +
        `VALUES ('${testedId}', ${Number(openId)}, '${fresh?.code}', ${Number(store?.id)}, '${accountId}', 4200, 'usd', 'requires_payment_method')`,
);
const PREPARE = 'mutation($t: Money!, $h: String) { createStripePaymentIntent(expectedTotal: $t, humanCheckToken: $h) { paidOrderCode humanCheck { provider siteKey } intent { paymentIntentId } } }';
const beforeLimit = await shop(PREPARE, { t: 1 });
check('a few declines ask for nothing extra', !/Too many cards/.test(errorOf(beforeLimit)) && !beforeLimit.data?.createStripePaymentIntent?.humanCheck, errorOf(beforeLimit));
for (let n = 0; n < 5; n++) {
    const declined = { id: testedId, object: 'payment_intent', amount: 4200, currency: 'usd', status: 'requires_payment_method', metadata: { order_code: fresh?.code }, last_payment_error: { message: 'Your card was declined.' } };
    await post('connect-webhook', stripeEvent(`evt_dec${n}${stamp}`, 'payment_intent.payment_failed', declined), connectSecret);
}
const atLimit = await shop(PREPARE, { t: 1 });
if (process.env.HUMAN_CHECK_PROVIDER === 'turnstile') {
    const asked = atLimit.data?.createStripePaymentIntent?.humanCheck;
    check('after five declined cards a new payment asks for the human check', asked?.provider === 'turnstile' && !!asked.siteKey && !atLimit.data.createStripePaymentIntent.intent, JSON.stringify(atLimit.data ?? atLimit.errors));
    // Run with Turnstile's always-passing test keys (docs/stripe-setup.md), which accept any token.
    const passed = await shop(PREPARE, { t: 1, h: 'XXXX.DUMMY.TOKEN.XXXX' });
    check('a passed check lets the payment go on (to the next check: the order must be waiting for payment)', !passed.data?.createStripePaymentIntent?.humanCheck && /Add the address and shipping/.test(errorOf(passed)), JSON.stringify(passed.data ?? passed.errors));
} else {
    check('after five declined cards, with no human check set up, a new payment waits', /Too many cards were declined/.test(errorOf(atLimit)), errorOf(atLimit));
}

console.log(failures ? `${failures} payment check(s) failed` : 'All payment checks passed');
process.exit(failures ? 1 : 0);
