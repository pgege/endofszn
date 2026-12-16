#!/usr/bin/env node
// Web research end to end, as the merchant assistant uses it: the web tools on the merchant MCP endpoint (each a fixed
// GraphQL operation), with a real browser (WEB_BROWSER_PROVIDER) and real search (WEB_SEARCH_PROVIDER). Needs commerce
// running, the seeded northside store, internet access, and for search a provider key such as TAVILY_API_KEY.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFileSync } from 'node:child_process';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
const skipSearch = process.argv.includes('--no-search');
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ''}`);
    if (!ok) failures++;
}

const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();

async function gql(api, query, bearer) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'vendure-token': north.token, authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ query }),
    });
    return res.json();
}

async function exchange(session, conversation, store) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session, actor: 'merchant-assistant', conversation, store }),
    });
    return (await res.json()).token;
}

const north = await (await fetch(`${base}/api/commerce/storefront?store=northside`)).json();
const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const conversation = `admin:verify-web-${stamp}`;
const token = await exchange(owner.token, conversation, north.token);
const client = new Client({ name: 'verify-web', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/merchant`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));

async function call(name, args) {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content?.filter(block => block.type === 'text').map(block => block.text).join('') ?? '';
    const images = result.content?.filter(block => block.type === 'image') ?? [];
    return { text, images, error: !!result.isError };
}
const browserOf = text => text.match(/^Browser (\d+) ·/m)?.[1];
const refOf = (text, pattern) => text.split('\n').find(line => pattern.test(line))?.match(/^(e\d+) /)?.[1];

const channelId = psql(`select id from channel where code = 'northside'`);
const before = { uses: Number(psql(`select count(*) from web_research_use where "channelId" = ${channelId}`)), log: Number(psql(`select count(*) from store_audit_event where "channelId" = ${channelId} and entity = 'WebResearch'`)) };
psql(`update web_browser_session set "closedAt" = now() where "channelId" = ${channelId} and "closedAt" is null`);

// The tools exist, as the gateway lists them.
const tools = (await client.listTools()).tools.map(tool => tool.name);
check('the merchant endpoint lists the web tools', ['web_search', 'browser_open', 'browser_act', 'browser_look', 'browser_read', 'browser_close'].every(name => tools.includes(name)), tools.join(', '));

// Open a page: outline with refs, a screenshot kept as a chat file, untrusted marking.
const opened = await call('browser_open', { url: 'https://example.com' });
const browser = browserOf(opened.text);
check('browser_open opens a public page', !opened.error && !!browser && /Example Domain/.test(opened.text), opened.text.slice(0, 200));
check('the answer marks web content as untrusted', /Untrusted content from the web/.test(opened.text));
check('the outline has refs to act on', /^e\d+ (link|heading)/m.test(opened.text));
check('a screenshot comes back as a picture and a chat file', opened.images.length === 1 && /file: \/api\/commerce\/assistant-files\/\d+/.test(opened.text), `${opened.images.length} images`);

// Click through to another site, then come back.
const link = refOf(opened.text, /^e\d+ link /);
const clicked = await call('browser_act', { browser, action: { click: link } });
check('browser_act clicks a link and lands on the next page', !clicked.error && /iana\.org/.test(clicked.text), clicked.text.slice(0, 200));
check('browser_act says what changed', /^Changed: /m.test(clicked.text));
const back = await call('browser_act', { browser, action: { back: true }, screenshot: false });
check('back returns to the first page, without a screenshot when asked', !back.error && /example\.com/.test(back.text) && back.images.length === 0);
const stale = await call('browser_act', { browser, action: { click: 'e999' } });
check("a ref that isn't on the page is explained", stale.error && /isn't on the page/.test(stale.text), stale.text);
const two = await call('browser_act', { browser, action: { click: link, back: true } });
check('two actions at once are refused', two.error && /exactly one action/.test(two.text), two.text);

// Read and look.
const read = await call('browser_read', { browser });
check('browser_read returns the text with links', !read.error && /This domain is for use/.test(read.text) && /\]\(https?:\/\//.test(read.text), read.text.slice(0, 200));
const look = await call('browser_look', { browser, full_page: true });
check('browser_look takes the whole page', !look.error && look.images.length >= 1, `${look.images.length} tiles`);

// Read-only: a form that posts is stopped; private addresses are refused.
const form = await call('browser_act', { browser, action: { goto: 'https://httpbin.org/forms/post' } });
const field = refOf(form.text, /^e\d+ textbox "Customer name/i) ?? refOf(form.text, /^e\d+ textbox /);
if (field) {
    await call('browser_act', { browser, action: { type: { ref: field, text: 'Verify' } }, screenshot: false });
    const submit = refOf(form.text, /^e\d+ button "Submit order"/i) ?? refOf(form.text, /^e\d+ button /);
    const submitted = await call('browser_act', { browser, action: { click: submit } });
    check('a form that sends data is stopped', /browsing is read-only, so it was stopped/.test(submitted.text), submitted.text.slice(0, 600));
    check('after a stopped form the browser is back on the page', /httpbin\.org\/forms\/post/.test(submitted.text) && /textbox "Customer name/i.test(submitted.text), submitted.text.slice(0, 300));
} else {
    check('httpbin form page opened', false, form.text.slice(0, 300));
}
const local = await call('browser_act', { browser, action: { goto: 'http://169.254.169.254/latest/meta-data/' } });
check('a private address (the cloud metadata service) is refused', local.error && /isn't a public website/.test(local.text), local.text);

// Limits: two browsers per store.
const second = await call('browser_open', { url: 'https://example.com', device: 'phone' });
check('a phone browser opens', !second.error && /· phone ·/.test(second.text), second.text.slice(0, 120));
const third = await call('browser_open', { url: 'https://example.com' });
check('a third browser in the store is refused', third.error && /already has 2 browsers open/.test(third.text), third.text);
check('browser_close closes', (await call('browser_close', { browser: browserOf(second.text) })).text === 'Closed.');
check('browser_close closes the first', (await call('browser_close', { browser })).text === 'Closed.');
const closed = await call('browser_act', { browser, action: { scroll: { direction: 'down' } } });
check('a closed browser says so', closed.error && /was closed/.test(closed.text), closed.text);

// The brand kit renders the site in the browser (one page counted and logged), and the public-address guard lets IPv4
// sites through (it once refused every IPv4 address).
const kit = await gql('admin-api', 'query { brandKitFromWebsite(url: "https://example.com") { url name } }', owner.token);
check('brandKitFromWebsite reads a public IPv4 site', kit.data?.brandKitFromWebsite?.url?.startsWith('https://example.com'), JSON.stringify(kit.errors ?? kit.data));

// Search.
if (!skipSearch) {
    const found = await call('web_search', { query: 'artisan sourdough bakery Toronto', limit: 3 });
    check('web_search returns results with content', !found.error && /^1\. /m.test(found.text) && /https?:\/\//.test(found.text), found.text.slice(0, 300));
    const pictures = await call('web_search', { query: 'minimal bakery packaging design', kind: 'images', limit: 8 });
    check('an image search returns a numbered contact sheet to look at', !pictures.error && /Contact sheet: /.test(pictures.text) && pictures.images.length === 1, pictures.text.slice(0, 300));
}

// Counted and logged.
const after = { uses: Number(psql(`select count(*) from web_research_use where "channelId" = ${channelId}`)), log: Number(psql(`select count(*) from store_audit_event where "channelId" = ${channelId} and entity = 'WebResearch'`)) };
check('searches and pages opened are counted for the daily limits', after.uses - before.uses === (skipSearch ? 4 : 6), `${after.uses - before.uses} counted`);
check('searches and pages opened are in the activity log, not every click', after.log - before.log === (skipSearch ? 4 : 6), `${after.log - before.log} entries`);
check('the log names the assistant', psql(`select count(*) from store_audit_event where "channelId" = ${channelId} and entity = 'WebResearch' and source = 'assistant' and "createdAt" > now() - interval '10 minutes'`) !== '0');

await client.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll web research checks passed');
process.exit(failures ? 1 : 0);
