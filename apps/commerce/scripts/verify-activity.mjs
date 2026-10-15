#!/usr/bin/env node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFileSync } from 'node:child_process';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const psql = sql => {
    try {
        execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qc', sql], { stdio: 'pipe' });
        return 'ok';
    } catch (error) {
        return String(error.stderr ?? error.message);
    }
};

const mira = await signInWithTestIssuer({ api: 'admin-api', email: `mira-activity-${stamp}@example.com`, givenName: 'Mira', familyName: 'Rossi' });
const store = (await gql('mutation { createStore(input: { name: "Activity Test", locale: "en-US" }) { code token } }', { bearer: mira.token })).data?.createStore;
const asMira = (query, variables) => gql(query, { token: store.token, bearer: mira.token, variables });
const adminId = (await asMira('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;

const product = (await asMira('mutation($i: CreateProductInput!) { createProduct(input: $i) { id } }', {
    i: { translations: [{ languageCode: 'en', name: 'Canvas Tote', slug: `canvas-tote-${stamp}`, description: '' }] },
})).data?.createProduct;
const variant = (await asMira('mutation($i: [CreateProductVariantInput!]!) { createProductVariants(input: $i) { id } }', {
    i: [{ productId: product?.id, sku: `TOTE-${stamp}`, price: 1000, stockOnHand: 10, translations: [{ languageCode: 'en', name: 'Tote' }] }],
})).data?.createProductVariants?.[0];
await asMira('mutation($i: [UpdateProductVariantInput!]!) { updateProductVariants(input: $i) { id } }', { i: [{ id: variant?.id, price: 1200 }] });
await asMira('mutation($i: [UpdateProductVariantInput!]!) { updateProductVariants(input: $i) { id } }', { i: [{ id: variant?.id, stockOnHand: 15 }] });
await asMira('mutation { updateStoreProfile(input: { name: "Activity Test Renamed" }) { name } }');
await asMira(`mutation { inviteStoreMember(input: { emailAddress: "sam-activity-${stamp}@example.com", role: STAFF }) { id } }`);

const exchange = await (
    await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session: mira.token, actor: 'merchant-assistant', conversation: `admin:${adminId}:activity-${stamp}`, store: store.token }),
    })
).json();
const tools = new Client({ name: 'verify-activity', version: '1.0.0' });
await tools.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/merchant`), { requestInit: { headers: { authorization: `Bearer ${exchange.token}` } } }),
);
const PRICE = 'mutation($i: [UpdateProductVariantInput!]!) { updateProductVariants(input: $i) { id price } }';
const ask = await tools.callTool({ name: 'run_mutation', arguments: { document: PRICE, variables: { i: [{ id: variant?.id, price: 1500 }] } } });
const request = ask.structuredContent?.kaboo_approval?.request;
await fetch(`${base}/internal/approvals/${request}/decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
    body: JSON.stringify({ owner: `admin:${adminId}`, conversation: `admin:${adminId}:activity-${stamp}`, decision: 'approved', scope: 'once' }),
});
await tools.callTool({
    name: 'run_mutation',
    arguments: { document: PRICE, variables: { i: [{ id: variant?.id, price: 1500 }] } },
    _meta: { toolCallId: `tool-${stamp}` },
});

await sleep(1500);
const activity = (await asMira('{ storeActivity(options: { take: 100 }) { totalItems items { source who summary changes entity } } }')).data?.storeActivity;
const items = activity?.items ?? [];
const find = (entity, test) => items.find(item => item.entity === entity && test(item));
check('the owner sees the store activity', (activity?.totalItems ?? 0) >= 6, `${activity?.totalItems} entries`);
check('creating a product is recorded with the person', !!find('Product', item => /Created product Canvas Tote/.test(item.summary) && item.who === 'Mira Rossi'));
const dashboardPrice = find('ProductVariantPrice', item => item.source === 'dashboard' && item.changes?.price?.after === 1200);
check('a price change records before and after', dashboardPrice?.changes?.price?.before === 1000 && /10\.00 → 12\.00/.test(dashboardPrice.summary), dashboardPrice?.summary);
check('the same change from the dashboard shows the person', dashboardPrice?.who === 'Mira Rossi');
const assistantPrice = find('ProductVariantPrice', item => item.source === 'assistant');
check(
    'an assistant price change shows who it acted for and who approved',
    assistantPrice?.who === 'Assistant, on behalf of Mira Rossi, approved by Mira Rossi' && assistantPrice.changes?.price?.before === 1200,
    assistantPrice?.who,
);
const stock = find('Stock', () => true);
check('a stock change records before and after', stock?.changes?.stockOnHand?.before === 10 && stock?.changes?.stockOnHand?.after === 15, stock?.summary);
check('store detail changes are recorded', !!find('Store', item => item.changes?.name?.after === 'Activity Test Renamed'));
check('team changes are recorded', !!find('StoreInvitation', item => item.summary.includes(`sam-activity-${stamp}`)));
check('the assistant approval is recorded', !!find('AssistantApproval', item => /Allowed catalog changes/.test(item.summary)));

check('activity entries cannot be changed', /append-only/.test(psql(`UPDATE store_audit_event SET summary = 'x' WHERE "entityId" = '${variant?.id}'`)));
check('activity entries cannot be deleted', /append-only/.test(psql(`DELETE FROM store_audit_event WHERE "entityId" = '${variant?.id}'`)));

const sam = await signInWithTestIssuer({ api: 'admin-api', email: `sam-activity-${stamp}@example.com` });
check("staff can't see the activity", forbidden(await gql('{ storeActivity { totalItems } }', { token: store.token, bearer: sam.token })));
const northAdmin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
check("another store's admin can't see it", forbidden(await gql('{ storeActivity { totalItems } }', { token: store.token, bearer: northAdmin.token })));

console.log(failures ? `${failures} activity check(s) failed` : 'All activity checks passed');
process.exit(failures ? 1 : 0);
