#!/usr/bin/env node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildClientSchema, getIntrospectionQuery, parse, validate } from 'graphql';
import { loadRecipes } from '../dist/recipes/recipe-library.js';
import { checkSkill } from './eos-commands.mjs';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const skills = process.env.SKILLS_URL ?? 'http://localhost:3103';
const gateway = process.env.GATEWAY_URL ?? 'http://localhost:8091/mcp';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const textOf = result => result.content?.map(block => block.text ?? '').join('') ?? '';

async function connect(url, token) {
    const client = new Client({ name: 'verify-skills', version: '1.0.0' });
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
    return client;
}

async function internal(path, body) {
    const res = await fetch(`${commerce}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify(body),
    });
    return res.json();
}

async function adminGql(query, { token, bearer, variables } = {}) {
    const res = await fetch(`${commerce}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const recipes = loadRecipes('skills').map(recipe => ({
    file: `skills/${recipe.name}/SKILL.md`,
    name: recipe.name,
    title: recipe.title,
    audience: recipe.audience,
    body: recipe.body,
    blocks: [...recipe.body.matchAll(/```graphql\n([\s\S]*?)```/g)].map(match => match[1]),
}));

const catalogue = async audience => (await fetch(`${skills}/api/agent/skills/catalog/${audience}`)).text();
const merchantCatalogue = await catalogue('merchant');
const shopperCatalogue = await catalogue('shopper');
check('the merchant catalogue lists every merchant recipe and no other', recipes.every(r => r.audience.includes('merchant') === merchantCatalogue.includes(`**${r.name}**`)));
check('the shopper catalogue lists every shopper recipe and no other', recipes.every(r => r.audience.includes('shopper') === shopperCatalogue.includes(`**${r.name}**`)));
check('the merchant catalogue tells the agent to read a skill in its computer before starting', /Before starting any task/.test(merchantCatalogue) && /cat \/skills\/<name>\/SKILL\.md/.test(merchantCatalogue));
check('the shopper catalogue tells the agent to load a recipe before starting', /Before starting any task/.test(shopperCatalogue) && /skills___load_skill/.test(shopperCatalogue));

// Merchant skills show eos commands (the agent's computer has no raw GraphQL): each must exist in the command list the
// workspace service builds, with real flags. Shopper skills show GraphQL (the shopper assistant's tools), checked
// against the live Shop API schema.
const workspace = process.env.WORKSPACE_URL ?? 'http://localhost:3106';
const manifest = await fetch(`${workspace}/internal/workspace/manifest`, { headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' } }).then(res => res.json());
const commandProblems = recipes
    .filter(recipe => recipe.audience.includes('merchant'))
    .flatMap(recipe => checkSkill(recipe.body, manifest).map(problem => `${recipe.file}: ${problem}`));
check(`every eos command in the merchant skills exists, with real flags, and none shows raw GraphQL (${manifest.commands?.length ?? 0} commands)`, !!manifest.commands?.length && commandProblems.length === 0, commandProblems.slice(0, 8).join(' | '));

const shopSchema = buildClientSchema(
    (await fetch(`${commerce}/shop-api`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: getIntrospectionQuery({ descriptions: false }) }) }).then(res => res.json())).data,
);
const invalid = [];
let blocks = 0;
for (const recipe of recipes.filter(item => item.audience.length === 1 && item.audience[0] === 'shopper')) {
    for (const block of recipe.blocks) {
        blocks++;
        let problems;
        try {
            problems = validate(shopSchema, parse(block)).map(error => error.message);
        } catch (error) {
            problems = [String(error.message ?? error)];
        }
        if (problems.length) invalid.push(`${recipe.file}: ${problems.join(' ').replace(/\s+/g, ' ').slice(0, 300)}`);
    }
}
check(`every GraphQL example in the shopper skills is valid against the Shop API (${blocks})`, invalid.length === 0, invalid.join(' | '));

const mira = await signInWithTestIssuer({ api: 'admin-api', email: `mira-skills-${stamp}@example.com`, givenName: 'Mira', familyName: 'Rossi' });
const store = (await adminGql('mutation { createStore(input: { name: "Skills Test", locale: "en-US" }) { code token } }', { bearer: mira.token })).data?.createStore;
const asMira = (query, variables) => adminGql(query, { token: store?.token, bearer: mira.token, variables });
const adminId = (await asMira('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
const conversation = `admin:${adminId}:skills-${stamp}`;
const exchange = await internal('/internal/assistant-sessions', { session: mira.token, actor: 'merchant-assistant', conversation, store: store?.token });

const anonymous = await connect(`${skills}/api/agent/skills/mcp`);
const listed = await anonymous.listTools();
check(
    'the skills MCP has one read-only tool, load_skill',
    listed.tools.length === 1 && listed.tools[0].name === 'load_skill' && listed.tools[0].annotations?.readOnlyHint === true,
);
check('without an assistant session no recipe is served', (await anonymous.callTool({ name: 'load_skill', arguments: { name: 'find-products' } })).isError === true);

const merchantSkills = await connect(`${skills}/api/agent/skills/mcp`, exchange.token);
const turn = `turn-${stamp}`;
const loaded = await merchantSkills.callTool({
    name: 'load_skill',
    arguments: { name: 'change-prices-and-stock' },
    _meta: { 'endofszn/turnId': turn, 'endofszn/runId': `run-a-${stamp}` },
});
const body = JSON.parse(textOf(loaded) || '{}');
check(
    'load_skill returns the recipe, with its title for the chat row',
    body.skill?.title === 'Change prices and stock' && /^\[Recipe loaded: Change prices and stock\]/.test(body.content ?? ''),
    textOf(loaded).slice(0, 120),
);
const unknown = await merchantSkills.callTool({ name: 'load_skill', arguments: { name: 'refund' } });
check('an unknown recipe name suggests close ones', unknown.isError === true && /cancel-or-refund-an-order/.test(textOf(unknown)), textOf(unknown).slice(0, 120));

const north = await (await fetch(`${commerce}/api/commerce/storefront?store=northside`)).json();
const shopper = await signInWithTestIssuer({ channelToken: north.token, email: `iso-skills-${stamp}@example.com` });
const shopperExchange = await internal('/internal/assistant-sessions', {
    session: shopper.token,
    actor: 'shopper-assistant',
    conversation: `northside:skills-${stamp}`,
    store: 'northside',
});
const shopperSkills = await connect(`${skills}/api/agent/skills/mcp`, shopperExchange.token);
const refused = await shopperSkills.callTool({ name: 'load_skill', arguments: { name: 'create-a-product' } });
check("a shopper's assistant can't load a merchant recipe", refused.isError === true && /merchant assistant/.test(textOf(refused)), textOf(refused).slice(0, 120));
const shopperLoad = await shopperSkills.callTool({ name: 'load_skill', arguments: { name: 'find-products' } });
check("a shopper's assistant loads shopper recipes", !shopperLoad.isError && JSON.parse(textOf(shopperLoad) || '{}').skill?.name === 'find-products');

const viaGateway = await fetch(gateway, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${exchange.token}` },
    body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'skills___load_skill', arguments: { name: 'run-a-sale' }, _meta: { 'endofszn/assistantSession': exchange.token } },
    }),
}).then(res => res.json()).catch(error => ({ error: String(error) }));
const gatewayText = viaGateway.result?.content?.[0]?.text ?? JSON.stringify(viaGateway.error ?? viaGateway).slice(0, 160);
check('through the gateway, the agents reach the recipes as skills___load_skill', JSON.parse(gatewayText.startsWith('{') ? gatewayText : '{}').skill?.name === 'run-a-sale', gatewayText.slice(0, 120));

const product = (await asMira('mutation($i: CreateProductInput!) { createProduct(input: $i) { id } }', {
    i: { translations: [{ languageCode: 'en', name: 'Harbor Mug', slug: `harbor-mug-${stamp}`, description: '' }] },
})).data?.createProduct;
const variant = (await asMira('mutation($i: [CreateProductVariantInput!]!) { createProductVariants(input: $i) { id } }', {
    i: [{ productId: product?.id, sku: `MUG-${stamp}`, price: 1800, stockOnHand: 10, translations: [{ languageCode: 'en', name: 'Harbor Mug' }] }],
})).data?.createProductVariants?.[0];
// The merchant assistant changes the store from its computer, which calls the Admin API as its assistant session with
// the run and turn; the change asks first, then runs once approved (in a later run of the same turn).
const PRICE = 'mutation($i: [UpdateProductVariantInput!]!) { updateProductVariants(input: $i) { id price } }';
const change = { i: [{ id: variant?.id, price: 1600 }] };
const asAssistant = run =>
    fetch(`${commerce}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'vendure-token': store?.token, authorization: `Bearer ${exchange.token}`, 'x-endofszn-run-id': run, 'x-endofszn-turn-id': turn },
        body: JSON.stringify({ query: PRICE, variables: change }),
    }).then(res => res.json());
const ask = await asAssistant(`run-a-${stamp}`);
const request = ask.errors?.find(error => error.extensions?.code === 'APPROVAL_REQUIRED')?.extensions?.approval?.request;
await internal(`/internal/approvals/${request}/decision`, { owner: `admin:${adminId}`, conversation, decision: 'approved', scope: 'once' });
await asAssistant(`run-b-${stamp}`);

await sleep(1500);
const activity = (await asMira('{ storeActivity(options: { take: 50 }) { items { source entity summary recipes } } }')).data?.storeActivity?.items ?? [];
const assistantPrice = activity.find(item => item.source === 'assistant' && item.entity === 'ProductVariantPrice');
check(
    'an approved change made after a resume names the recipe loaded earlier in the same turn',
    assistantPrice?.recipes?.includes('Change prices and stock') === true,
    JSON.stringify(assistantPrice?.recipes),
);
check('changes made in the dashboard name no recipe', activity.filter(item => item.source === 'dashboard').every(item => item.recipes.length === 0));

console.log(failures ? `\n${failures} check(s) failed` : '\nAll skills checks passed');
process.exit(failures ? 1 : 0);
