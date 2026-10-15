#!/usr/bin/env node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
const email = `tools-${stamp}@example.com`;
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function assistantFor(store, session) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session, actor: 'shopper-assistant', conversation: `${store.code}:tools-${stamp}`, store: store.code }),
    });
    return (await res.json()).token;
}

async function connect(token) {
    const client = new Client({ name: 'verify-tools', version: '1.0.0' });
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/shopper`), { requestInit: { headers } }));
    return client;
}

async function run(client, kind, document, variables) {
    const started = performance.now();
    const result = await client.callTool({ name: kind === 'query' ? 'run_query' : 'run_mutation', arguments: { document, variables } });
    const text = result.content?.map(block => block.text ?? '').join('') ?? '';
    let body;
    try {
        body = JSON.parse(text);
    } catch {
        body = undefined;
    }
    return { error: result.isError ? text : undefined, data: body?.data, ms: Math.round(performance.now() - started) };
}

const lookup = async code => (await fetch(`${base}/api/commerce/storefront?store=${code}`)).json();
const north = await lookup('northside');
const summit = await lookup('summit');
const session = (await signInWithTestIssuer({ channelToken: north.token, email, givenName: 'Tool', familyName: 'Tester' })).token;
const summitSession = (await signInWithTestIssuer({ channelToken: summit.token, email, givenName: 'Tool', familyName: 'Tester' })).token;
check('shopper signed in at Northside', !!session);

const anonymous = await run(await connect(), 'query', '{ activeOrder { id } }');
check('tools refuse calls without a session', !!anonymous.error, anonymous.error?.slice(0, 50));
const tools = await connect(await assistantFor(north, session));
const invalid = await run(tools, 'query', '{ product { nope } }');
check('invalid input is rejected with a reason', /Cannot query field|required/.test(invalid.error ?? ''), invalid.error?.slice(0, 60));

const collections = await run(tools, 'query', '{ collections(options: { topLevelOnly: true }) { items { slug } } }');
check('collections are listed', collections.data?.collections?.items?.some(c => c.slug === 'hoodies'), collections.data?.collections?.items?.map(c => c.slug).join(','));

const search = await run(
    tools,
    'query',
    '{ search(input: { term: "hoodie", groupByProduct: true, take: 10 }) { totalItems items { slug productName productAsset { preview } } } }',
);
check('search finds the hoodie', search.data?.search?.items?.some(item => item.slug === 'midweight-pullover-hoodie'), `${search.ms} ms, ${search.data?.search?.totalItems} results`);

const PRODUCT = 'query($slug: String!) { product(slug: $slug) { name variants { id sku stockLevel options { code group { code } } } } }';
const product = await run(tools, 'query', PRODUCT, { slug: 'midweight-pullover-hoodie' });
const variants = product.data?.product?.variants ?? [];
const option = (variant, group) => variant.options.find(o => o.group.code === group)?.code;
const blackM = variants.find(v => option(v, 'size') === 'm' && option(v, 'color') === 'black') ?? variants.find(v => v.sku === 'NS-HOOD-M-BLK');
const soldOut = variants.find(v => v.sku === 'NS-HOOD-L-GRY');
check('a product lists variants with options and stock', !!blackM && soldOut?.stockLevel === 'OUT_OF_STOCK', `${product.ms} ms`);
check("another merchant's product is not visible", (await run(tools, 'query', PRODUCT, { slug: 'ridgeline-rain-shell' })).data?.product === null);

const controller = new AbortController();
const events = [];
const stream = fetch(`${base}/api/commerce/events?vendure-token=${north.token}`, {
    headers: { authorization: `Bearer ${session}`, accept: 'text/event-stream' },
    signal: controller.signal,
})
    .then(async res => {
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
    })
    .catch(() => {});
await new Promise(resolve => setTimeout(resolve, 400));

const CART = '{ id totalQuantity subTotalWithTax currencyCode lines { id quantity productVariant { id } } }';
const ADD = `mutation($id: ID!, $qty: Int!) { addItemToOrder(productVariantId: $id, quantity: $qty) { ... on Order ${CART} ... on ErrorResult { errorCode message } } }`;
const added = await run(tools, 'mutation', ADD, { id: blackM?.id, qty: 2 });
const line = added.data?.addItemToOrder?.lines?.[0];
check('adding to the cart adds the variant, without asking', line?.quantity === 2, `${added.ms} ms`);
await new Promise(resolve => setTimeout(resolve, 800));
check('the shopper SSE stream received cart.updated', events.includes('ready') && events.includes('cart.updated'), events.join(','));

const tooMany = await run(tools, 'mutation', ADD, { id: soldOut?.id, qty: 1 });
check('an out-of-stock add explains itself instead of failing', !!tooMany.data?.addItemToOrder?.errorCode, tooMany.data?.addItemToOrder?.errorCode);

const cart = await run(tools, 'query', `{ activeOrder ${CART} }`);
check('the cart shows the same line', cart.data?.activeOrder?.lines?.[0]?.id === line?.id);
const updated = await run(tools, 'mutation', `mutation($id: ID!) { adjustOrderLine(orderLineId: $id, quantity: 1) { ... on Order ${CART} } }`, { id: line?.id });
check('adjustOrderLine changes the quantity', updated.data?.adjustOrderLine?.lines?.[0]?.quantity === 1);
const removed = await run(tools, 'mutation', `mutation($id: ID!) { removeOrderLine(orderLineId: $id) { ... on Order ${CART} } }`, { id: line?.id });
check('removeOrderLine removes the line', removed.data?.removeOrderLine?.lines?.length === 0);

const orders = await run(tools, 'query', '{ activeCustomer { orders(options: { filter: { active: { eq: false } }, take: 5 }) { totalItems } } }');
check('placed orders answer for a new shopper', orders.data?.activeCustomer?.orders?.totalItems === 0);
check('an unknown order is hidden', (await run(tools, 'query', '{ orderByCode(code: "NOPE1234") { code } }')).data?.orderByCode === null);

const summitTools = await connect(await assistantFor(summit, summitSession));
const summitCart = await run(summitTools, 'query', `{ activeOrder ${CART} }`);
check("a Summit session sees the Summit cart, not Northside's", !summitCart.error && (summitCart.data?.activeOrder?.lines?.length ?? 0) === 0);

const gateway = process.env.GATEWAY_URL ?? 'http://localhost:8091/mcp';
async function viaGateway(token) {
    const res = await fetch(gateway, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
                name: 'shopper___run_query',
                arguments: { document: '{ activeCustomer { emailAddress } }' },
                _meta: { 'endofszn/assistantSession': token },
            },
        }),
    });
    return JSON.parse((await res.json()).result?.content?.[0]?.text ?? '{}').data?.activeCustomer?.emailAddress;
}
const otherEmail = `tools-other-${stamp}@example.com`;
const otherSession = (await signInWithTestIssuer({ channelToken: north.token, email: otherEmail })).token;
const first = await viaGateway(await assistantFor(north, session));
const second = await viaGateway(await assistantFor(north, otherSession));
check('through the gateway, each caller acts as themselves', first === email && second === otherEmail, `${first} / ${second}`);

controller.abort();
await stream;
console.log(failures ? `\n${failures} check(s) failed` : '\nAll tool checks passed');
process.exit(failures ? 1 : 0);
