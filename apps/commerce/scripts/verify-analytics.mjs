#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(api, query, { token, bearer, variables, headers = {} } = {}) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'vendure-token': token } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
            ...headers,
        },
        body: JSON.stringify({ query, variables }),
    });
    return { body: await res.json() };
}

const errorOf = body => body.errors?.[0]?.message ?? '';
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `analytics-owner-${stamp}@example.com`, givenName: 'Ari' });
const createStore = async name =>
    (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).body.data?.createStore;
const store = await createStore(`Analytics Co ${stamp % 10000}`);
const other = await createStore(`Quiet Co ${stamp % 10000}`);
const asOwner = (query, variables, target = store) => gql('admin-api', query, { token: target.token, bearer: owner.token, variables });
const shop = (query, variables, headers, target = store) => gql('shop-api', query, { token: target.token, variables, headers });

const CONSENT = '{ storefrontAnalytics { consentRequired } }';
const consentFor = async country => (await shop(CONSENT, undefined, country ? { 'cloudfront-viewer-country': country } : {})).body.data?.storefrontAnalytics?.consentRequired;
check('consent is asked when the country is unknown', (await consentFor()) === true);
check('and in the EU, the UK and Switzerland', (await consentFor('DE')) === true && (await consentFor('GB')) === true && (await consentFor('CH')) === true);
check('but not in the US', (await consentFor('US')) === false);

const RECORD = 'mutation($events: [StorefrontEventInput!]!) { recordStorefrontEvents(events: $events) }';
const record = async (events, target = store) => (await shop(RECORD, { events }, {}, target)).body;
const event = (type, visitorId, extra = {}) => ({ type, visitorId, sessionId: visitorId, path: '/', device: 'mobile', ...extra });

const visitors = Array.from({ length: 10 }, () => randomUUID());
const steps = { page_view: 10, product_view: 6, add_to_cart: 4, checkout_started: 3, payment_submitted: 2, order_placed: 1 };
const batch = Object.entries(steps).flatMap(([type, count]) => visitors.slice(0, count).map(visitor => event(type, visitor)));
for (let index = 0; index < batch.length; index += 20) {
    const result = await record(batch.slice(index, index + 20));
    if (result.data?.recordStorefrontEvents !== true) check('the storefront records events', false, errorOf(result));
}
check('the storefront records the funnel events', true);
await record(visitors.slice(0, 2).map(visitor => event('page_view', visitor)));

const refusals = [
    ['an unknown event type', [event('ad_click', visitors[0])], /Unknown event type/],
    ['a visitor id that is not a random UUID', [event('page_view', 'customer-42')], /random UUIDs/],
    ['a path that is not a page on the store', [event('page_view', visitors[0], { path: 'https://elsewhere.example/' })], /starting with \//],
    ['a web vital out of range', [event('web_vital', visitors[0], { metric: 'LCP', value: -5 })], /web vital/],
    ['an experiment without its variant', [event('page_view', visitors[0], { experimentId: '1' })], /experiment needs/],
    ['more than 20 events at once', Array.from({ length: 21 }, () => event('page_view', visitors[0])), /at most 20/],
];
for (const [label, events, pattern] of refusals) {
    check(`${label} is refused`, pattern.test(errorOf(await record(events))), errorOf(await record(events)));
}

const vitals = [
    ...[1200, 1800, 2400, 5200].map(value => event('web_vital', visitors[0], { metric: 'LCP', value })),
    ...[0.01, 0.02, 0.3, 0.4].map(value => event('web_vital', visitors[1], { metric: 'CLS', value, device: 'desktop' })),
    event('web_vital', visitors[2], { metric: 'INP', value: 120 }),
];
check('real-visit web vitals are recorded', (await record(vitals)).data?.recordStorefrontEvents === true);

const FUNNEL = '{ storefrontFunnel(days: 30) { days visitors conversionRate steps { type label visitors fromPrevious } } }';
const funnel = (await asOwner(FUNNEL)).body.data?.storefrontFunnel;
check(
    'the funnel counts distinct visitors at each step',
    funnel?.steps.map(step => step.visitors).join() === '10,6,4,3,2,1',
    funnel?.steps.map(step => `${step.type}:${step.visitors}`).join(' '),
);
check('with the share that reached each step from the one before', funnel?.steps[1].fromPrevious === 0.6 && funnel.steps[0].fromPrevious === null);
check('and the conversion rate', funnel?.visitors === 10 && funnel.conversionRate === 0.1);

const VITALS = '{ storefrontWebVitals(days: 28) { metric device p75 samples rating } }';
const measured = (await asOwner(VITALS)).body.data?.storefrontWebVitals ?? [];
const lcp = measured.find(item => item.metric === 'LCP' && item.device === 'mobile');
const cls = measured.find(item => item.metric === 'CLS' && item.device === 'desktop');
check('web vitals give the 75th percentile per metric and device', lcp?.p75 === 3100 && lcp.samples === 4 && cls?.samples === 4, JSON.stringify(measured));
check("and rate it by Google's thresholds", lcp?.rating === 'needs-improvement' && cls?.rating === 'poor' && measured.find(item => item.metric === 'INP')?.rating === 'good');
const quiet = (await asOwner(FUNNEL, undefined, other)).body.data?.storefrontFunnel;
check("another store's funnel is its own", quiet?.visitors === 0 && quiet.steps.every(step => step.visitors === 0));
check('shoppers can\'t read the funnel', !!errorOf((await shop(FUNNEL)).body));

psql(
    `INSERT INTO storefront_event ("createdAt", "updatedAt", "channelId", type, "visitorId", "sessionId", path, device) VALUES (now() - interval '91 days', now(), ${store.id}, 'page_view', '${randomUUID()}', '${randomUUID()}', '/old', 'desktop')`,
);
const platform = await signInWithTestIssuer({ api: 'admin-api', email: 'platform-check@endofszn.test', groups: ['platform-admins'] });
const cleanup = await gql('admin-api', 'mutation { runScheduledTask(id: "endofszn-remove-old-storefront-events") { success } }', { bearer: platform.token });
let old = '1';
for (let attempt = 0; attempt < 30 && old !== '0'; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    old = psql(`SELECT count(*) FROM storefront_event WHERE "channelId" = ${store.id} AND path = '/old'`);
}
check(
    'events older than 90 days are deleted every night, newer ones stay',
    cleanup.body.data?.runScheduledTask?.success === true && old === '0' && Number(psql(`SELECT count(*) FROM storefront_event WHERE "channelId" = ${store.id}`)) > 0,
    errorOf(cleanup.body),
);

console.log(failures ? `${failures} analytics check(s) failed` : 'All analytics checks passed');
process.exit(failures ? 1 : 0);
