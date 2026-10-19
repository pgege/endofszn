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

async function exchange(session, actor, conversation, store) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session, actor, conversation, store }),
    });
    return (await res.json()).token;
}

async function connect(audience, token) {
    const client = new Client({ name: 'verify-approvals', version: '1.0.0' });
    await client.connect(
        new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/${audience}`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
    );
    return client;
}

async function decide(request, body, key = process.env.COMMERCE_INTERNAL_KEY) {
    const res = await fetch(`${base}/internal/approvals/${encodeURIComponent(request ?? 'none')}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { 'x-internal-key': key } : {}) },
        body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
}

async function mutate(client, document, variables, store) {
    const result = await client.callTool({ name: 'run_mutation', arguments: { document, variables, ...(store ? { store } : {}) } });
    const approval = result.structuredContent?.kaboo_approval;
    if (approval) return { approval };
    const text = result.content?.map(block => block.text ?? '').join('') ?? '';
    try {
        return { body: JSON.parse(text) };
    } catch {
        return { error: text };
    }
}

const PRICE = 'mutation($input: [UpdateProductVariantInput!]!) { updateProductVariants(input: $input) { id price } }';
const NOTE = 'mutation($input: AddNoteToOrderInput!) { addNoteToOrder(input: $input) { id } }';

const ava = await signInWithTestIssuer({ api: 'admin-api', email: `ava-${stamp}@example.com`, givenName: 'Ava' });
const createStore = async name =>
    (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { code token } }`, { bearer: ava.token })).data
        ?.createStore;
const first = await createStore(`Ava One ${stamp}`);
const second = await createStore(`Ava Two ${stamp}`);
const own = store => (query, variables) => gql('admin-api', query, { token: store.token, bearer: ava.token, variables });
const adminId = (await own(first)('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
const owner = `admin:${adminId}`;

async function variantIn(store) {
    const product = (await own(store)('mutation($i: CreateProductInput!) { createProduct(input: $i) { id } }', {
        i: { translations: [{ languageCode: 'en', name: `Cap ${store.code}`, slug: `cap-${store.code}`, description: '' }] },
    })).data?.createProduct;
    return (await own(store)('mutation($i: [CreateProductVariantInput!]!) { createProductVariants(input: $i) { id } }', {
        i: [{ productId: product?.id, sku: `CAP-${store.code}`, price: 1000, stockOnHand: 5, translations: [{ languageCode: 'en', name: 'Cap' }] }],
    })).data?.createProductVariants?.[0]?.id;
}
const v1 = await variantIn(first);
const v2 = await variantIn(second);
const priceOf = async (store, id) => (await own(store)(`{ productVariant(id: "${id}") { price } }`)).data?.productVariant?.price;
const price = (id, amount) => ({ input: [{ id, price: amount }] });

const conversation = `${owner}:approvals-${stamp}`;
let token = await exchange(ava.token, 'merchant-assistant', conversation, first.token);
let tools = await connect('merchant', token);
const ask = async (variables, store, document = PRICE) => (await mutate(tools, document, variables, store)).approval;

const asked = await ask(price(v1, 1111));
check(
    'a change nobody approved asks instead of running',
    asked?.subject?.key === `store:${first.code}/catalog` && asked.scopes.includes('thread') && (await priceOf(first, v1)) === 1000,
    asked?.subject?.label,
);
check('the request names the store', asked?.subject?.label === `catalog changes in Ava One ${stamp}`);
check('request IDs are long and random', typeof asked?.request === 'string' && asked.request.length >= 22);
const direct = await gql('admin-api', PRICE, { token: first.token, bearer: token, variables: price(v1, 1111) });
check(
    'the same change sent straight to the Admin API is refused too',
    direct.errors?.[0]?.extensions?.code === 'APPROVAL_REQUIRED' && (await priceOf(first, v1)) === 1000,
);

check('the decision route refuses a caller without the internal key', (await decide(asked.request, { owner, conversation, decision: 'approved' }, '')).status === 401);
check('an unknown request is refused', (await decide('not-a-request', { owner, conversation, decision: 'approved' })).status === 404);
check("someone else's decision is refused", (await decide(asked.request, { owner: 'admin:1', conversation, decision: 'approved' })).status === 403);
check('a decision from another conversation is refused', (await decide(asked.request, { owner, conversation: `${conversation}-x`, decision: 'approved' })).status === 403);
check('approving once is accepted', (await decide(asked.request, { owner, conversation, decision: 'approved', scope: 'once' })).status === 200);
check('a request is decided only once', (await decide(asked.request, { owner, conversation, decision: 'denied' })).status === 409);
const ran = await mutate(tools, PRICE, price(v1, 1111));
check('the approved change runs', ran.body?.data?.updateProductVariants?.[0]?.price === 1111, JSON.stringify(ran).slice(0, 100));
check('a used approval does not run the change again', !!(await ask(price(v1, 1111))));

const other = await ask(price(v1, 2222));
await decide(other.request, { owner, conversation, decision: 'approved', scope: 'once' });
check('an approval for other variables does not cover this call', !!(await ask(price(v1, 3333))) && (await priceOf(first, v1)) === 1111);
check('an approval in one store does not cover another', !!(await ask(price(v2, 2222), second.code)) && (await priceOf(second, v2)) === 1000);

const chat = await ask(price(v1, 4444));
await decide(chat.request, { owner, conversation, decision: 'approved', scope: 'thread' });
const chatRun = await mutate(tools, PRICE, price(v1, 4444));
const nextRun = await mutate(tools, PRICE, price(v1, 5555));
check(
    '"Allow for this chat" covers the next catalog change in that store',
    chatRun.body?.data && nextRun.body?.data?.updateProductVariants?.[0]?.price === 5555,
    JSON.stringify(nextRun).slice(0, 80),
);
check('it does not cover another store', !!(await ask(price(v2, 4444), second.code)));
const chips = (await own(first)('query($c: String!) { assistantApprovals(conversation: $c) { id label expiresAt } }', { c: conversation })).data
    ?.assistantApprovals;
const hours = chips?.[0] ? Math.round((Date.parse(chips[0].expiresAt) - Date.now()) / 3_600_000) : 0;
check('the chat lists what it allows, for 12 hours', chips?.length === 1 && chips[0].label === `catalog changes in Ava One ${stamp}` && hours === 12, `${chips?.[0]?.label} ${hours}h`);
check('Stop revokes it', (await own(first)('mutation($id: ID!) { revokeAssistantApproval(id: $id) }', { id: chips?.[0]?.id })).data?.revokeAssistantApproval === true);
check('after Stop the next change asks again', !!(await ask(price(v1, 6666))));
const again = await ask(price(v1, 6000));
await decide(again.request, { owner, conversation, decision: 'approved', scope: 'thread' });
execFileSync('psql', [
    process.env.COMMERCE_DATABASE_URL,
    '-qc',
    `UPDATE assistant_approval SET "expiresAt" = "expiresAt" - interval '13 hours' WHERE request = '${again.request}'`,
]);
check('a chat approval ends after 12 hours', !!(await ask(price(v1, 6001))));

const draft = async () => (await own(first)('mutation { createDraftOrder { id code } }')).data?.createDraftOrder;
const orderA = await draft();
const orderB = await draft();
const note = id => ({ input: { id, note: 'Checked by the assistant', isPublic: false } });
const orderAsk = await ask(note(orderA.id), undefined, NOTE);
check(
    'order changes ask per order, naming it',
    orderAsk?.subject?.key === `store:${first.code}/orders/${orderA.id}` && orderAsk.subject.label.includes(`#${orderA.code}`),
    orderAsk?.subject?.label,
);
await decide(orderAsk.request, { owner, conversation, decision: 'approved', scope: 'thread' });
check('allowing changes to one order covers that order', !!(await mutate(tools, NOTE, note(orderA.id))).body?.data?.addNoteToOrder);
check('another order still asks', !!(await ask(note(orderB.id), undefined, NOTE)));

const team = await ask({ input: { emailAddress: `teammate-${stamp}@example.com`, role: 'STAFF' } }, undefined, 'mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }');
check('team changes can only be approved once', team?.scopes?.length === 1 && team.scopes[0] === 'once');
check('a scope the request did not offer is refused', (await decide(team.request, { owner, conversation, decision: 'approved', scope: 'thread' })).status === 400);

const denied = await ask(price(v1, 7000));
const denial = await decide(denied.request, { owner, conversation, decision: 'denied', reason: 'Too low for this season' });
check('a denial is recorded with its reason', denial.status === 200 && denial.body.status === 'denied');
check('after a denial the change asks again', !!(await ask(price(v1, 7000))) && (await priceOf(first, v1)) !== 7000);

const edited = await ask(price(v1, 7100));
await decide(edited.request, { owner, conversation, decision: 'approved', scope: 'once', input: { document: PRICE, variables: price(v1, 7200) } });
check('an edited change runs as edited', (await mutate(tools, PRICE, price(v1, 7200))).body?.data?.updateProductVariants?.[0]?.price === 7200);
const elsewhere = await ask(price(v1, 7300));
const sideways = await decide(elsewhere.request, {
    owner,
    conversation,
    decision: 'approved',
    input: { document: 'mutation { updateStoreProfile(input: { name: "Other" }) { name } }', variables: {} },
});
check('an edit that covers something else is refused', sideways.status === 400);

const later = await ask(price(v1, 8888));
execFileSync('psql', [
    process.env.COMMERCE_DATABASE_URL,
    '-qc',
    `UPDATE assistant_session SET "expiresAt" = "expiresAt" - interval '16 minutes' WHERE conversation = '${conversation}'`,
]);
await decide(later.request, { owner, conversation, decision: 'approved', scope: 'once' });
const ended = token;
token = await exchange(ava.token, 'merchant-assistant', conversation, first.token);
check('the conversation continues with a new assistant session', !!token && token !== ended);
tools = await connect('merchant', token);
check(
    'an answer given after the session ended still applies to the conversation',
    (await mutate(tools, PRICE, price(v1, 8888))).body?.data?.updateProductVariants?.[0]?.price === 8888,
);

const COMMAND = 'mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { exitCode } }';
const designA = (await own(first)('mutation { createStudioDesign(name: "Approvals A") { id } }')).data?.createStudioDesign?.id;
const designB = (await own(first)('mutation { createStudioDesign(name: "Approvals B") { id } }')).data?.createStudioDesign?.id;
for (const command of ['ls app', 'cat DESIGN.md', 'studio status']) {
    const read = await mutate(tools, COMMAND, { design: designA, command });
    const ran = !read.approval && !!read.body?.data?.runStudioCommand && read.body.data.runStudioCommand.exitCode !== 1;
    check(`a read-only studio command runs without asking: ${command}`, ran, JSON.stringify(read).slice(0, 200));
}
const WRITE = "printf 'export const a = 1;\\n' > app/approvals.ts";
const codeAsk = await ask({ design: designA, command: WRITE }, undefined, COMMAND);
check(
    'a studio command that edits asks to edit that design’s code, once or for the chat',
    codeAsk?.subject?.key === `store:${first.code}/design-code/${designA}` && codeAsk.scopes.join(',') === 'once,thread',
    JSON.stringify(codeAsk?.scopes),
);
check('approving it once is accepted', (await decide(codeAsk.request, { owner, conversation, decision: 'approved', scope: 'once' })).status === 200);
check(
    'the same answer again is accepted, so answering again after a refusal works',
    (await decide(codeAsk.request, { owner, conversation, decision: 'approved', scope: 'once' })).status === 200,
);
check('a different answer after it is still refused', (await decide(codeAsk.request, { owner, conversation, decision: 'denied' })).status === 409);
const once = await mutate(tools, COMMAND, { design: designA, command: WRITE });
check('approved once, that command runs', once.body?.data?.runStudioCommand?.exitCode === 0, JSON.stringify(once).slice(0, 300));
const nextAsk = await ask({ design: designA, command: 'rm app/approvals.ts' }, undefined, COMMAND);
check('the next edit asks again', !!nextAsk?.request);
await decide(nextAsk.request, { owner, conversation, decision: 'approved', scope: 'thread' });
const allowed = await mutate(tools, COMMAND, { design: designA, command: 'rm app/approvals.ts' });
check('allowed for the chat, commands on that design run', allowed.body?.data?.runStudioCommand?.exitCode === 0, JSON.stringify(allowed).slice(0, 300));
check(
    'another design still asks',
    (await ask({ design: designB, command: WRITE }, undefined, COMMAND))?.subject?.key === `store:${first.code}/design-code/${designB}`,
);
check('a write dressed as a read still asks', !!(await ask({ design: designB, command: 'cat app/root.tsx > app/copy.tsx' }, undefined, COMMAND))?.request);
for (const id of [designA, designB]) await own(first)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id });

const north = await (await fetch(`${base}/api/commerce/storefront?store=northside`)).json();
const shopper = await signInWithTestIssuer({ channelToken: north.token, email: `approvals-shopper-${stamp}@example.com` });
const shopTools = await connect('shopper', await exchange(shopper.token, 'shopper-assistant', `northside:approvals-${stamp}`, 'northside'));
const variant = (await gql('shop-api', '{ search(input: { take: 1, inStock: true }) { items { productVariantId } } }', { token: north.token })).data?.search
    ?.items?.[0]?.productVariantId;
const cart = await mutate(shopTools, 'mutation($v: ID!) { addItemToOrder(productVariantId: $v, quantity: 1) { ... on Order { totalQuantity } } }', { v: variant });
check("the shopper's cart changes run without asking", cart.body?.data?.addItemToOrder?.totalQuantity === 1, JSON.stringify(cart).slice(0, 80));
const address = await mutate(
    shopTools,
    'mutation($a: CreateAddressInput!) { setOrderShippingAddress(input: $a) { ... on Order { id } } }',
    { a: { streetLine1: '1 Main St', city: 'Toronto', postalCode: 'M5V 1A1', countryCode: 'CA' } },
);
check('other shopper changes ask', !!address.approval, JSON.stringify(address).slice(0, 80));

console.log(failures ? `${failures} approval check(s) failed` : 'All approval checks passed');
process.exit(failures ? 1 : 0);
