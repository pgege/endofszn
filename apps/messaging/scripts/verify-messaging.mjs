#!/usr/bin/env node
// Checks the messaging backbone against the running local stack (commerce, messaging, Mailpit): a new store's sending
// setup, who may use messaging through commerce's Admin API, alerts and preferences, the bell and its live updates,
// the activity log, the assistant's approvals, and a shopper sign-in code through the Cognito Lambda's handler.
//   nx run messaging:verify      (yarn dev running)
import { createRequire } from 'node:module';
import { findEmail } from '../../../scripts/mailpit.mjs';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const require = createRequire(import.meta.url);
const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const messaging = process.env.MESSAGING_URL ?? 'http://localhost:3104';
const key = process.env.COMMERCE_INTERNAL_KEY ?? '';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(query, { token, bearer, variables } = {}) {
    const res = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const errorOf = body => body.errors?.[0]?.message ?? '';
const codeOf = body => body.errors?.[0]?.extensions?.code;
const forbidden = body => codeOf(body) === 'FORBIDDEN';
const emailFor = label => `msg-${label}-${stamp}@example.com`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function person(label) {
    const signIn = await signInWithTestIssuer({ api: 'admin-api', email: emailFor(label), givenName: label[0].toUpperCase() + label.slice(1), familyName: 'Tester' });
    return { email: emailFor(label), bearer: signIn.token };
}
const at = (who, store) => (query, variables) => gql(query, { token: store.token, bearer: who.bearer, variables });

async function waitFor(what, check, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await sleep(300);
    }
    return null;
}

function listen(store, bearer) {
    const controller = new AbortController();
    const events = [];
    const opened = fetch(`${base}/api/commerce/events/admin?vendure-token=${store.token}`, { headers: { authorization: `Bearer ${bearer}`, accept: 'text/event-stream' }, signal: controller.signal }).then(async res => {
        if (!res.ok) return res.status;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        (async () => {
            for (;;) {
                const { value, done } = await reader.read().catch(() => ({ done: true }));
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                for (const frame of buffer.split('\n\n').slice(0, -1)) {
                    const type = frame.match(/^event: (.*)$/m)?.[1];
                    const data = frame.match(/^data: (.*)$/m)?.[1];
                    if (type) events.push({ type, data: data ? JSON.parse(data).data : undefined });
                }
                buffer = buffer.slice(buffer.lastIndexOf('\n\n') + 2);
            }
        })();
        return res.status;
    });
    return { events, opened, stop: () => controller.abort() };
}

const NOTIFICATIONS = '{ notifications(options: { take: 20 }) { items { id title link readAt } totalItems } unreadNotificationCount }';
const SENDING = '{ emailSending { sender { fromName fromAddress replyTo } domains { name kind status } limits { dailyCampaignCap warmupStage campaignsPaused } } }';
const RULES = '{ alertRules { id name eventType builtIn enabled channels recipients { roles addresses } } }';
const CREATE_RULE = 'mutation($input: AlertRuleInput!) { createAlertRule(input: $input) { id name channels frequency } }';

// A store, its owner and a staff member.
const pat = await person('pat');
const store = (await gql(`mutation { createStore(input: { name: "Messaging Check ${stamp % 10000}", locale: "en-CA" }) { id code token } }`, { bearer: pat.bearer })).data?.createStore;
check('a merchant creates a store', !!store?.code);
const asPat = at(pat, store);
const lee = await person('lee');
await asPat('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: lee.email, role: 'STAFF' } });
const invitation = await findEmail({ to: lee.email, subject: 'invited you' });
check('the invitation is emailed from EndofSzn through messaging', invitation?.from?.Name === 'EndofSzn' && /Accept the invitation/.test(invitation?.html ?? ''), invitation?.subject);
const leeJoined = await signInWithTestIssuer({ api: 'admin-api', email: lee.email, givenName: 'Lee', familyName: 'Tester' });
const asLee = at({ bearer: leeJoined.token }, store);

// The store's sending setup, made when the store was created.
const sending = await waitFor('the sending domain', async () => {
    const body = await asPat(SENDING);
    return body.data?.emailSending?.domains?.some(domain => domain.status === 'VERIFIED') ? body.data.emailSending : null;
});
check('a new store gets its own verified sending domain', sending?.domains?.[0]?.kind === 'PLATFORM' && sending.domains[0].name.startsWith(`${store.code}.`), sending?.domains?.[0]?.name);
check('its sender is the store, replying to the owner', sending?.sender?.fromName?.startsWith('Messaging Check') && sending.sender.fromAddress === `hello@${sending.domains[0].name}` && sending.sender.replyTo === pat.email, sending?.sender?.fromAddress);
check('campaigns start at warm-up stage 1 (500 a day)', sending?.limits?.warmupStage === 1 && sending.limits.dailyCampaignCap === 500 && !sending.limits.campaignsPaused);

// Who may use messaging.
check('the owner reads their notifications', Array.isArray((await asPat(NOTIFICATIONS)).data?.notifications?.items));
check('staff read theirs too (everyone in the store can use marketing)', Array.isArray((await asLee(NOTIFICATIONS)).data?.notifications?.items), errorOf(await asLee(NOTIFICATIONS)));
const stranger = await person('stranger');
check("someone outside the store is refused", forbidden(await at(stranger, store)(NOTIFICATIONS)));
const noStore = await gql(NOTIFICATIONS, { bearer: pat.bearer });
check('with no store selected, messaging is refused (marketing permissions exist only inside a store)', forbidden(noStore) || /Select a store/.test(errorOf(noStore)), errorOf(noStore));
check("platform settings are refused to a store owner", forbidden(await asPat('{ platformMessagingSettings { businessAddress } }')));

// Sender changes, in the activity log.
const renamed = await asPat('mutation { updateEmailSender(input: { fromName: "Fahmee Check", replyTo: "orders@example.com" }) { fromName replyTo } }');
check('the sender name and reply-to change', renamed.data?.updateEmailSender?.fromName === 'Fahmee Check' && renamed.data.updateEmailSender.replyTo === 'orders@example.com', errorOf(renamed));
check('a sender name with an address in it is refused', /plain name/.test(errorOf(await asPat('mutation { updateEmailSender(input: { fromName: "Me <a@b.c>" }) { fromName } }'))));

// Store alerts.
const rules = (await asPat(RULES)).data?.alertRules ?? [];
const builtIn = rules.find(rule => rule.builtIn && rule.eventType === 'order.paid');
check('every store has the built-in alerts (new orders to owners)', builtIn?.recipients?.roles?.includes('OWNER') && builtIn.enabled, rules.map(rule => rule.name).join(', '));
check("a built-in alert can't be deleted", /can’t be deleted/.test(errorOf(await asPat('mutation($id: String!) { deleteAlertRule(id: $id) }', { id: builtIn?.id }))));
const created = await asPat(CREATE_RULE, { input: { name: 'Orders to support', eventType: 'order.paid', recipients: { roles: [], people: [], addresses: [emailFor('support')] }, channels: ['EMAIL'], frequency: 'INSTANT', enabled: true } });
check('an owner adds an alert for an outside address', created.data?.createAlertRule?.channels?.[0] === 'EMAIL', errorOf(created));
check('an alert with nobody to tell is refused', /Choose who gets the alert/.test(errorOf(await asPat(CREATE_RULE, { input: { name: 'Nobody', eventType: 'order.paid', recipients: { roles: [], people: [], addresses: [] }, channels: ['IN_APP'], frequency: 'INSTANT', enabled: true } }))));
check("sign-in codes can't be alerted on", /can’t be alerted/.test(errorOf(await asPat(CREATE_RULE, { input: { name: 'Codes', eventType: 'auth.code', recipients: { roles: ['OWNER'], people: [], addresses: [] }, channels: ['IN_APP'], frequency: 'INSTANT', enabled: true } }))));
const activity = await waitFor('the activity entries', async () => {
    const entries = (await asPat('{ storeActivity(options: { take: 20 }) { items { summary } } }')).data?.storeActivity?.items ?? [];
    return entries.some(entry => entry.summary === 'Added the alert Orders to support') && entries.some(entry => entry.summary === 'Changed the email sender to Fahmee Check') ? entries : null;
});
check('alert and sender changes are in the activity log', !!activity);

// Preferences and quiet hours (each person's own).
const pref = await asLee('mutation { setNotificationPreference(input: { eventType: "order.paid", inApp: true, email: true, frequency: HOURLY }) { eventType email frequency } }');
check('staff choose an hourly email digest for orders', pref.data?.setNotificationPreference?.frequency === 'HOURLY', errorOf(pref));
const quiet = await asLee('mutation { setQuietHours(input: { start: "22:00", end: "07:00", timeZone: "America/Toronto" }) { quietHours { start end timeZone } } }');
check('and quiet hours', quiet.data?.setQuietHours?.quietHours?.timeZone === 'America/Toronto', errorOf(quiet));
check('a time zone that does not exist is refused', /time zone/.test(errorOf(await asLee('mutation { setQuietHours(input: { start: "22:00", end: "07:00", timeZone: "Mars/Olympus" }) { quietHours { start } } }'))));
const patSettings = (await asPat('{ notificationSettings { preferences { eventType frequency email } quietHours { start } } }')).data?.notificationSettings;
check("one person's choices don't change another's", patSettings?.quietHours === null && patSettings.preferences.find(p => p.eventType === 'order.paid')?.frequency === 'INSTANT');

// An order: the bell, live, and the outside alert. (The order confirmation through commerce's outbox is checked by
// commerce's verify-guest-checkout.)
const stream = listen(store, pat.bearer);
check('the owner opens the dashboard stream', (await stream.opened) === 200);
const code = `MC${stamp % 100000}`;
const sent = await fetch(`${messaging}/internal/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': key },
    body: JSON.stringify({
        id: `verify:${stamp}:order`, type: 'order.paid', store: store.code, occurredAt: new Date().toISOString(), actor: { kind: 'shopper', userId: null, name: null }, subject: null,
        payload: {
            order: { id: '1', code, placedAt: new Date().toISOString(), lines: [{ name: 'Sourdough', variant: null, quantity: 1, total: { amount: 900, currency: 'CAD' }, image: null }], discounts: [], subtotal: { amount: 900, currency: 'CAD' }, shipping: { amount: 0, currency: 'CAD' }, tax: { amount: 117, currency: 'CAD' }, total: { amount: 1017, currency: 'CAD' }, statusUrl: `https://checkout.example.com/${store.code}/orders/${code}?token=t`, shippingAddress: null },
            customer: { email: emailFor('shopper'), firstName: 'Sam' },
        },
    }),
});
check('messaging takes an order event', sent.status === 202);
const live = await waitFor('the live notification', async () => stream.events.find(event => event.type === 'notification.created' && event.data?.title === `Order ${code} paid`));
check('the owner’s bell gets it live', !!live && live.data.unread >= 1, live?.data?.title);
const bell = (await asPat(NOTIFICATIONS)).data;
const item = bell?.notifications?.items?.find(entry => entry.title === `Order ${code} paid`);
check('and it is in their inbox, linking to the order', !!item && item.link === '/dashboard/orders/1');
check("staff don't get it in the bell (the built-in alert goes to owners)", !(await asLee(NOTIFICATIONS)).data?.notifications?.items?.some(entry => entry.title === `Order ${code} paid`));
const confirmation = await findEmail({ to: emailFor('shopper'), subject: code });
check('the shopper gets the confirmation from the store’s sender', confirmation?.from?.Name === 'Fahmee Check' && confirmation.from.Address === sending?.sender?.fromAddress, confirmation?.from?.Address);
const outside = await findEmail({ to: emailFor('support'), subject: code });
check('the support address gets the alert email', /Fahmee Check|Messaging Check/.test(outside?.subject ?? '') && outside?.subject?.includes(`Order ${code} paid`), outside?.subject);
const read = await asPat('mutation($ids: [String!]) { markNotificationsRead(ids: $ids) }', { ids: [item?.id] });
check('opening it marks it read', read.data?.markNotificationsRead === 1);
check("another store's owner can't mark it", (await at(stranger, store)('mutation($ids: [String!]) { markNotificationsRead(ids: $ids) }', { ids: [item?.id] })).errors?.length > 0);
const sentList = (await asPat('{ emailDeliveries(options: { take: 10 }) { items { recipient subject status } } }')).data?.emailDeliveries?.items ?? [];
check('the store sees the emails it sent', sentList.some(entry => entry.recipient === emailFor('shopper') && ['SENT', 'DELIVERED'].includes(entry.status)));
stream.stop();

// The assistant: reading is free, store alerts ask every time, personal settings can be allowed for the chat.
const adminId = (await asPat('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
const sessionResponse = await fetch(`${base}/internal/assistant-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': key },
    body: JSON.stringify({ session: pat.bearer, actor: 'merchant-assistant', conversation: `admin:${adminId}:messaging-${stamp}`, store: store.token }),
});
const assistant = { bearer: (await sessionResponse.json()).token };
const asAssistant = at(assistant, store);
check('the assistant reads notifications without asking', Array.isArray((await asAssistant(NOTIFICATIONS)).data?.notifications?.items));
const alertAsk = (await asAssistant(CREATE_RULE, { input: { name: 'By the assistant', eventType: 'order.paid', recipients: { roles: ['OWNER'], people: [], addresses: [] }, channels: ['IN_APP'], frequency: 'INSTANT', enabled: true } })).errors?.find(error => error.extensions?.code === 'APPROVAL_REQUIRED')?.extensions?.approval;
check('a store alert from the assistant asks every time', alertAsk?.subject?.key?.endsWith('/alerts') && alertAsk.scopes.length === 1 && alertAsk.scopes[0] === 'once', JSON.stringify(alertAsk?.scopes));
const prefAsk = (await asAssistant('mutation { setNotificationPreference(input: { eventType: "order.paid", inApp: false, email: false, frequency: INSTANT }) { eventType } }')).errors?.find(error => error.extensions?.code === 'APPROVAL_REQUIRED')?.extensions?.approval;
check('changing notification settings can be allowed for the chat', prefAsk?.scopes?.includes('thread'), JSON.stringify(prefAsk?.scopes));
check("platform settings can't be changed by the assistant", (await asAssistant('mutation { updatePlatformMessagingSettings(input: { businessAddress: "x" }) { businessAddress } }')).errors?.length > 0);

// A shopper sign-in code, through the Cognito Lambda's handler (decryption stands in for KMS): platform email from
// EndofSzn, even when a caller names the store, so the store's team can't read it.
const { handle } = require('../../auth-email/dist/handler.js');
const shopperEmail = emailFor('code-shopper');
await handle(
    { triggerSource: 'CustomEmailSender_Authentication', userPoolId: 'local_shoppers', userName: 'shopper', request: { type: 'customEmailSenderRequestV1', code: 'ENCRYPTED', clientMetadata: { store: store.code }, userAttributes: { email: shopperEmail, given_name: 'Sam' } } },
    {
        decrypt: async () => '204816',
        internalKey: async () => key,
        post: (url, init) => fetch(url, { method: 'POST', ...init }),
        env: { SHOPPER_ISSUER: 'https://issuer.local/local_shoppers', MERCHANT_ISSUER: 'https://issuer.local/local_merchants', MESSAGING_URL: messaging },
        now: () => new Date(),
    },
);
const shopperCode = await findEmail({ to: shopperEmail, subject: 'Your EndofSzn code' });
check('a shopper sign-in code arrives from EndofSzn, with the code inside and not in the subject', shopperCode?.from?.Name === 'EndofSzn' && /204816/.test(shopperCode?.html ?? '') && !/204816/.test(shopperCode?.subject ?? ''), shopperCode?.subject);
for (const [who, as] of [['owner', asPat], ['staff', asLee]]) {
    const listed = (await as(`{ emailDeliveries(options: { recipient: "${shopperEmail}" }) { totalItems } }`)).data?.emailDeliveries;
    check(`the store’s ${who} never sees shoppers’ codes in its sent emails`, listed?.totalItems === 0, JSON.stringify(listed));
}

console.log(failures ? `\n${failures} messaging checks failed` : '\nAll messaging checks passed');
process.exit(failures ? 1 : 0);
