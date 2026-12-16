#!/usr/bin/env node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function connect(audience, token) {
    const client = new Client({ name: 'verify-merchant-tools', version: '1.0.0' });
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/${audience}`), { requestInit: { headers } }));
    return client;
}

async function exchange(session, actor, conversation, store) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session, actor, conversation, store }),
    });
    return (await res.json()).token;
}

const textOf = result => result.content?.map(block => block.text ?? '').join('\n') ?? '';
const call = async (client, name, args) => {
    const result = await client.callTool({ name, arguments: args });
    return { result, text: textOf(result), error: !!result.isError };
};
const lookup = async store => (await fetch(`${base}/api/commerce/storefront?store=${store}`)).json();
const north = await lookup('northside');

const anonymous = await connect('merchant');
const { tools } = await anonymous.listTools();
const byName = Object.fromEntries(tools.map(tool => [tool.name, tool]));
check(
    'the merchant MCP lists the five GraphQL tools and the seven preset ones (files and web)',
    ['search_schema', 'describe_types', 'validate', 'run_query', 'run_mutation', 'files_run', 'web_search', 'browser_open', 'browser_act', 'browser_look', 'browser_read', 'browser_close'].every(
        name => byName[name],
    ) && tools.length === 12,
    tools.map(tool => tool.name).join(','),
);
check(
    'the read tools are annotated read-only',
    ['search_schema', 'describe_types', 'validate', 'run_query'].every(name => byName[name].annotations?.readOnlyHint === true),
);
check('run_mutation is annotated destructive', byName.run_mutation.annotations?.destructiveHint === true && byName.run_mutation.annotations?.readOnlyHint === false);
check('the merchant tools take a store', !!byName.run_query.inputSchema?.properties?.store);
const resources = await anonymous.listResources();
check('the merchant guide is an MCP resource', resources.resources.some(resource => resource.uri === 'endofszn://guides/merchant'));
const guide = await anonymous.readResource({ uri: 'endofszn://guides/merchant' });
check('the guide has example operations', /products\(options/.test(guide.contents?.[0]?.text ?? ''));
check('running without an assistant session is refused', (await call(anonymous, 'run_query', { document: '{ me { id } }' })).error);

const merchant = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const merchantToken = await exchange(merchant.token, 'merchant-assistant', `admin:mcp-${stamp}`, north.token);
const tools1 = await connect('merchant', merchantToken);

const found = await call(tools1, 'search_schema', { terms: 'store profile' });
check('search_schema finds our extensions', /storeProfile/.test(found.text) && /updateStoreProfile/.test(found.text) && /input UpdateStoreProfileInput/.test(found.text));
const prices = await call(tools1, 'search_schema', { terms: 'product variant price' });
check('search_schema finds Vendure operations', /updateProductVariants/.test(prices.text));
const studio = await call(tools1, 'search_schema', { terms: 'studio design command files' });
check('search_schema finds the mounted studio fields', /runStudioCommand/.test(studio.text) && /studioDesignFiles/.test(studio.text) && /type StudioCommandResult/.test(studio.text), studio.text.slice(0, 300));
const firstDesign = JSON.parse((await call(tools1, 'run_query', { document: '{ studioDesigns { id } }' })).text).data?.studioDesigns?.[0]?.id;
const shot = await call(tools1, 'run_query', { document: 'query($d: String!) { studioPreviewShot(design: $d, device: phone) { url width height mimeType } }', variables: { d: firstDesign } });
const pictures = shot.result.content?.filter(block => block.type === 'image') ?? [];
check(
    'a preview screenshot reaches the model as a picture, not as text',
    pictures.length === 1 && pictures[0].mimeType === 'image/jpeg' && pictures[0].data.length > 1000 && /"url":"\(image 1 below\)"/.test(shot.text) && !/base64/.test(shot.text),
    shot.text.slice(0, 200),
);
const described = await call(tools1, 'describe_types', { names: ['StoreProfile', 'NoSuchType'] });
check('describe_types returns SDL with descriptions', /type StoreProfile/.test(described.text) && /redirect/i.test(described.text) && /Unknown type NoSuchType/.test(described.text));
check('validate accepts a valid query', (await call(tools1, 'validate', { document: '{ products(options: { take: 5 }) { totalItems } }' })).text.startsWith('Valid query'));
check('validate explains an invalid query', /Cannot query field/.test((await call(tools1, 'validate', { document: '{ products { nope } }' })).text));

const products = await call(tools1, 'run_query', { document: '{ products(options: { take: 100 }) { totalItems } }' });
check('run_query reads the selected store as the person', JSON.parse(products.text).data?.products?.totalItems === 5, products.text.slice(0, 80));
const summit = await call(tools1, 'run_query', { document: '{ products(options: { take: 1 }) { totalItems } }', store: 'summit' });
check("another merchant's store is refused", /FORBIDDEN|not currently authorized/i.test(summit.text));
check('an unknown store is refused', /Unknown store/.test((await call(tools1, 'run_query', { document: '{ me { id } }', store: 'no-such-store' })).text));
check('run_query refuses mutations', /only reads/.test((await call(tools1, 'run_query', { document: 'mutation { updateStoreProfile(input: { name: "x" }) { name } }' })).text));
check('run_mutation refuses queries', /only changes/.test((await call(tools1, 'run_mutation', { document: '{ me { id } }' })).text));
check(
    'deny-listed platform mutations are refused',
    /not available to the assistant/.test((await call(tools1, 'run_mutation', { document: 'mutation { deleteChannel(id: "2") { result } }' })).text),
);
check(
    'the person signs up with Stripe themselves: payment setup is refused to the assistant',
    /not available to the assistant/.test((await call(tools1, 'run_mutation', { document: 'mutation { startStorePayments(businessType: INDIVIDUAL) { status } }' })).text) &&
        /not available to the assistant/.test((await call(tools1, 'run_mutation', { document: 'mutation { createStripeAccountSession { clientSecret } }' })).text),
);
const directDenied = await fetch(`${base}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${merchantToken}`, 'vendure-token': north.token },
    body: JSON.stringify({ query: 'mutation { logout { success } }' }),
});
check('deny-listed mutations are refused on the API too', /not available to the assistant/.test(JSON.stringify(await directDenied.json())));
const deep = '{ collections { items { parent { parent { parent { parent { parent { parent { parent { parent { parent { parent { id } } } } } } } } } } } } }';
check('queries deeper than 10 levels are refused', /levels deep/.test((await call(tools1, 'run_query', { document: deep })).text));
check('take above 100 is refused', /take is at most 100/.test((await call(tools1, 'run_query', { document: '{ products(options: { take: 500 }) { totalItems } }' })).text));
check(
    'take above 100 in variables is refused',
    /take is at most 100/.test(
        (await call(tools1, 'run_query', { document: 'query($o: ProductListOptions) { products(options: $o) { totalItems } }', variables: { o: { take: 101 } } })).text,
    ),
);
const big = await call(tools1, 'run_query', { document: '{ __schema { types { name description fields { name description } } } }' });
check('responses are cut at 64 KB', Buffer.byteLength(big.text) <= 64 * 1024 && /cut at 64 KB/.test(big.text), `${Buffer.byteLength(big.text)} bytes`);

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `mcp-owner-${stamp}@example.com` });
const ownStore = (
    await (
        await fetch(`${base}/admin-api`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}` },
            body: JSON.stringify({ query: 'mutation { createStore(input: { name: "MCP Staff Test", locale: "en-US" }) { code token } }' }),
        })
    ).json()
).data?.createStore;
await fetch(`${base}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}`, 'vendure-token': ownStore.token },
    body: JSON.stringify({ query: `mutation { inviteStoreMember(input: { emailAddress: "mcp-staff-${stamp}@example.com", role: STAFF }) { id } }` }),
});
const staff = await signInWithTestIssuer({ api: 'admin-api', email: `mcp-staff-${stamp}@example.com` });
const staffTools = await connect('merchant', await exchange(staff.token, 'merchant-assistant', `admin:mcp-staff-${stamp}`, ownStore.token));
check(
    "the assistant can't do what the person's role doesn't allow",
    /FORBIDDEN|not currently authorized/i.test((await call(staffTools, 'run_query', { document: '{ storeProfile { name } }' })).text),
);
check('the assistant can do what the role allows', JSON.parse((await call(staffTools, 'run_query', { document: '{ products(options: { take: 1 }) { totalItems } }' })).text).data?.products?.totalItems === 0);

const shopper = await signInWithTestIssuer({ channelToken: north.token, email: `mcp-shopper-${stamp}@example.com` });
const shopperToken = await exchange(shopper.token, 'shopper-assistant', `northside:mcp-${stamp}`, 'northside');
const shopTools = await connect('shopper', shopperToken);
const shopList = await shopTools.listTools();
check('the shopper MCP has the same five tools, without a store argument', shopList.tools.length === 5 && !shopList.tools.find(tool => tool.name === 'run_query').inputSchema?.properties?.store);
const search = await call(shopTools, 'run_query', { document: '{ search(input: { term: "hoodie", groupByProduct: true }) { totalItems items { productName } } }' });
check('the shopper assistant searches the store', (JSON.parse(search.text).data?.search?.totalItems ?? 0) > 0, search.text.slice(0, 80));
check('the shopper guide is an MCP resource', (await shopTools.listResources()).resources.some(resource => resource.uri === 'endofszn://guides/shopper'));
check('the merchant MCP refuses a shopper assistant session', /other API/.test((await call(await connect('merchant', shopperToken), 'run_query', { document: '{ me { id } }' })).text));
check('the shopper MCP refuses a merchant assistant session', /other API/.test((await call(await connect('shopper', merchantToken), 'run_query', { document: '{ activeOrder { id } }' })).text));

console.log(failures ? `${failures} merchant tool check(s) failed` : 'All merchant tool checks passed');
process.exit(failures ? 1 : 0);
