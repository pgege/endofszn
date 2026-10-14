#!/usr/bin/env node
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const email = `tools-${Date.now()}@example.com`;
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function shop(token, query, bearer) {
    const res = await fetch(`${base}/shop-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'vendure-token': token, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query }),
    });
    return { body: await res.json(), authToken: res.headers.get('vendure-auth-token') };
}

async function tool(name, input, bearer) {
    const started = performance.now();
    const res = await fetch(`${base}/api/agent/${name}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify(input),
    });
    return { status: res.status, body: await res.json(), ms: Math.round(performance.now() - started) };
}

async function signIn(store) {
    return (await signInWithTestIssuer({ channelToken: store.token, email, givenName: 'Tool', familyName: 'Tester' })).token;
}

const lookup = async code => (await fetch(`${base}/api/commerce/storefront?store=${code}`)).json();
const north = await lookup('northside');
const summit = await lookup('summit');
const session = await signIn(north);
const summitSession = await signIn(summit);
check('shopper signed in at Northside', !!session);

const anonymous = await tool('get_cart', {});
check('tools refuse calls without a session', anonymous.status === 401, `HTTP ${anonymous.status}`);
const badInput = await tool('get_product', {}, session);
check('invalid input is rejected with a reason', badInput.status === 400 && /slug/.test(JSON.stringify(badInput.body)), `HTTP ${badInput.status}`);

const collections = await tool('list_collections', {}, session);
check('list_collections', collections.body.collections?.some(c => c.slug === 'hoodies'), collections.body.collections?.map(c => c.slug).join(','));

const search = await tool('search_products', { query: 'hoodie' }, session);
const hoodie = search.body.products?.find(p => p.slug === 'midweight-pullover-hoodie');
check('search_products finds the hoodie', !!hoodie, `${search.ms} ms, ${search.body.total} results`);

const product = await tool('get_product', { slug: 'midweight-pullover-hoodie' }, session);
const blackM = product.body.product?.variants?.find(v => v.options?.size === 'M' && v.options?.color === 'Black');
const soldOut = product.body.product?.variants?.find(v => v.sku === 'NS-HOOD-L-GRY');
check('get_product lists variants with options and stock', !!blackM && soldOut?.in_stock === false, `${product.ms} ms`);

const otherStore = await tool('get_product', { slug: 'ridgeline-rain-shell' }, session);
check("another merchant's product is not visible", otherStore.body.found === false);

const controller = new AbortController();
const events = [];
const stream = fetch(`${base}/api/commerce/events?vendure-token=${north.token}`, {
    headers: { authorization: `Bearer ${session}`, accept: 'text/event-stream' },
    signal: controller.signal,
}).then(async res => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        for (const frame of buffer.split('\n\n').slice(0, -1)) {
            const type = frame.match(/^event: (.*)$/m)?.[1];
            if (type) events.push(type);
        }
        buffer = buffer.slice(buffer.lastIndexOf('\n\n') + 2);
    }
}).catch(() => {});
await new Promise(resolve => setTimeout(resolve, 400));

const added = await tool('add_to_cart', { variant_id: blackM?.variant_id, quantity: 2 }, session);
const line = added.body.cart?.lines?.[0];
check('add_to_cart adds the variant', added.body.ok === true && line?.quantity === 2, `${added.ms} ms`);
await new Promise(resolve => setTimeout(resolve, 800));
check('the shopper SSE stream received cart.updated', events.includes('ready') && events.includes('cart.updated'), events.join(','));

const tooMany = await tool('add_to_cart', { variant_id: soldOut?.variant_id, quantity: 1 }, session);
check('out-of-stock add explains itself instead of failing', tooMany.body.ok === false && !!tooMany.body.message, tooMany.body.message);

const cart = await tool('get_cart', {}, session);
check('get_cart shows the same cart', cart.body.lines?.[0]?.line_id === line?.line_id);
const updated = await tool('update_cart_line', { line_id: line?.line_id, quantity: 1 }, session);
check('update_cart_line changes the quantity', updated.body.cart?.lines?.[0]?.quantity === 1);
const removed = await tool('update_cart_line', { line_id: line?.line_id, quantity: 0 }, session);
check('quantity 0 removes the line', removed.body.cart?.lines?.length === 0);

const orders = await tool('list_orders', {}, session);
check('list_orders answers for a new shopper', orders.body.total === 0);
const order = await tool('get_order', { code: 'NOPE1234' }, session);
check('get_order hides unknown orders', order.body.found === false);

const crossCart = await tool('get_cart', {}, summitSession);
check("a Summit session sees the Summit cart, not Northside's", crossCart.status === 200 && crossCart.body.lines?.length === 0);

controller.abort();
await stream;
console.log(failures ? `\n${failures} check(s) failed` : '\nAll tool checks passed');
process.exit(failures ? 1 : 0);
