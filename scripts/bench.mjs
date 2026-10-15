import { signInWithTestIssuer } from './test-issuer.mjs';

const API = process.env.API_URL ?? 'http://localhost:3100';
const COMMERCE = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:8091/mcp';
const [store = 'northside', email = 'shopper@example.com'] = process.argv.slice(2);

const { token: channel } = await (await fetch(`${API}/api/storefront?store=${store}`)).json();
const shopHeaders = { 'content-type': 'application/json', 'vendure-token': channel };

async function shop(query, variables, headers = shopHeaders) {
  const res = await fetch(`${COMMERCE}/shop-api`, { method: 'POST', headers, body: JSON.stringify({ query, variables }) });
  const body = await res.json();
  if (body.errors) throw new Error(body.errors[0].message);
  return { data: body.data, res };
}

const { token: session } = await signInWithTestIssuer({ base: COMMERCE, channelToken: channel, email });
const authed = { ...shopHeaders, authorization: `Bearer ${session}` };
const assistant = await (
  await fetch(`${COMMERCE}/internal/assistant-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
    body: JSON.stringify({ session, actor: 'shopper-assistant', conversation: `${store}:bench-${Date.now()}`, store }),
  })
).json();

async function measure(name, total, concurrency, run) {
  const latencies = [];
  let failures = 0;
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        next++;
        const t = performance.now();
        try {
          await run();
          latencies.push(performance.now() - t);
        } catch {
          failures++;
        }
      }
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  latencies.sort((a, b) => a - b);
  const pct = p => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))]?.toFixed(1);
  return { scenario: name, requests: total, concurrency, p50_ms: pct(50), p95_ms: pct(95), rps: Math.round(latencies.length / seconds), failures };
}

function toolCall(url, name, args) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${assistant.token}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args, _meta: { 'endofszn/assistantSession': assistant.token } },
    }),
  }).then(async res => {
    if (!res.ok) throw new Error(String(res.status));
    const body = await res.json();
    if (body.error || body.result?.isError) throw new Error('tool error');
  });
}

const searchQuery = '{ search(input: { term: "tee", groupByProduct: true, take: 24 }) { totalItems items { productName } } }';
const variantId = (await shop('{ product(slug: "essential-heavyweight-tee") { variants { id stockLevel } } }')).data.product.variants.find(
  v => v.stockLevel !== 'OUT_OF_STOCK',
).id;

const results = [];
results.push(await measure('storefront search (Shop API)', 300, 10, () => shop(searchQuery)));
results.push(
  await measure('assistant search (commerce MCP run_query)', 300, 10, () =>
    toolCall(`${COMMERCE}/api/agent/mcp/shopper`, 'run_query', { document: searchQuery }),
  ),
);
results.push(
  await measure('add to cart (Shop API addItemToOrder)', 30, 1, () =>
    shop('mutation($id: ID!) { addItemToOrder(productVariantId: $id, quantity: 1) { __typename } }', { id: variantId }, authed),
  ),
);
results.push(
  await measure('assistant search via the MCP gateway', 150, 5, () => toolCall(GATEWAY, 'shopper___run_query', { document: searchQuery })),
);

const { data } = await shop('{ activeOrder { lines { id productVariant { id } } } }', undefined, authed);
for (const line of data.activeOrder?.lines.filter(l => l.productVariant.id === variantId) ?? []) {
  await shop('mutation($id: ID!) { removeOrderLine(orderLineId: $id) { __typename } }', { id: line.id }, authed);
}

console.table(results);
