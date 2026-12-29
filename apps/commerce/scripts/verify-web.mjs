#!/usr/bin/env node
// Web research end to end, as the merchant assistant uses it from its computer: the web operations of the Admin API
// (eos web search, eos browser open|act|look|read|close) called with its assistant session, with a real browser
// (WEB_BROWSER_PROVIDER) and real search (WEB_SEARCH_PROVIDER). Needs commerce running, the seeded northside store,
// internet access, and for search a provider key such as TAVILY_API_KEY.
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

async function gql(api, query, bearer, variables) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'vendure-token': north.token, authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ query, variables }),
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
const VIEW = 'session url title device outline changes notes screenshots { url width height }';
/** One web operation as the assistant: its result, or its error message. */
async function call(query, variables) {
    const body = await gql('admin-api', query, token, variables);
    const error = body.errors?.[0]?.message;
    return { data: body.data ? Object.values(body.data)[0] : null, error, text: error ?? '' };
}
const open = (url, device) => call(`mutation($url: String!, $device: BrowserDevice) { openBrowser(url: $url, device: $device, conversation: "${conversation}") { ${VIEW} } }`, { url, device });
const act = (session, action, screenshot = true) => call(`mutation($s: ID!, $a: BrowserActionInput!, $shot: Boolean) { browserAct(session: $s, action: $a, screenshot: $shot) { ${VIEW} } }`, { s: session, a: action, shot: screenshot });
const close = session => call('mutation($s: ID!) { closeBrowser(session: $s) }', { s: session });
const refOf = (outline, pattern) => (outline ?? '').split('\n').find(line => pattern.test(line))?.match(/^\s*(e\d+) /)?.[1];

const channelId = psql(`select id from channel where code = 'northside'`);
const before = { uses: Number(psql(`select count(*) from web_research_use where "channelId" = ${channelId}`)), log: Number(psql(`select count(*) from store_audit_event where "channelId" = ${channelId} and entity = 'WebResearch'`)) };
psql(`update web_browser_session set "closedAt" = now() where "channelId" = ${channelId} and "closedAt" is null`);

// Open a page: an outline with refs to act on, a screenshot, untrusted marking.
const opened = await open('https://example.com');
const browser = opened.data?.session;
check('openBrowser opens a public page', !opened.error && !!browser && /Example Domain/.test(opened.data.title + opened.data.outline), opened.error ?? opened.data?.title);
check('the page is marked as untrusted web content', opened.data?.notes?.some(note => /untrusted/i.test(note)) || /untrusted/i.test(opened.data?.outline ?? ''), JSON.stringify(opened.data?.notes));
check('the outline has refs to act on', /(^|\n)\s*e\d+ (link|heading)/.test(opened.data?.outline ?? ''), (opened.data?.outline ?? '').slice(0, 200));
check('a screenshot comes back', (opened.data?.screenshots?.length ?? 0) === 1 && /^(data:image|\/api\/commerce\/assistant-files\/)/.test(opened.data.screenshots[0].url), opened.data?.screenshots?.[0]?.url?.slice(0, 60));

// Click through to another site, then come back.
const link = refOf(opened.data?.outline, /^\s*e\d+ link /);
const clicked = await act(browser, { click: link });
check('browserAct clicks a link and lands on the next page', !clicked.error && /iana\.org/.test(clicked.data?.url ?? ''), clicked.error ?? clicked.data?.url);
check('browserAct says what changed', (clicked.data?.changes?.length ?? 0) > 0);
const back = await act(browser, { back: true }, false);
check('back returns to the first page, without a screenshot when asked', !back.error && /example\.com/.test(back.data?.url ?? '') && back.data.screenshots.length === 0);
const stale = await act(browser, { click: 'e999' });
check("a ref that isn't on the page is explained", /isn't on the page/.test(stale.text), stale.text);
const two = await act(browser, { click: link, back: true });
check('two actions at once are refused', /exactly one action/.test(two.text), two.text);

// Read and look.
const read = await call('query($s: ID!) { browserRead(session: $s) { text } }', { s: browser });
check('browserRead returns the text with links', !read.error && /This domain is for use/.test(read.data?.text ?? '') && /\]\(https?:\/\//.test(read.data?.text ?? ''), (read.error ?? read.data?.text ?? '').slice(0, 200));
const look = await call(`mutation($s: ID!) { browserLook(session: $s, fullPage: true) { ${VIEW} } }`, { s: browser });
check('browserLook takes the whole page', !look.error && (look.data?.screenshots?.length ?? 0) >= 1, `${look.data?.screenshots?.length} tiles`);

// Read-only: a form that posts is stopped; private addresses are refused.
const form = await act(browser, { goto: 'https://httpbin.org/forms/post' });
const field = refOf(form.data?.outline, /^\s*e\d+ textbox "Customer name/i) ?? refOf(form.data?.outline, /^\s*e\d+ textbox /);
if (field) {
    await act(browser, { type: { ref: field, text: 'Verify' } }, false);
    const submit = refOf(form.data?.outline, /^\s*e\d+ button "Submit order"/i) ?? refOf(form.data?.outline, /^\s*e\d+ button /);
    const submitted = await act(browser, { click: submit });
    const said = submitted.text + JSON.stringify(submitted.data?.notes ?? []);
    check('a form that sends data is stopped', /browsing is read-only, so it was stopped/.test(said), said.slice(0, 400));
    check('after a stopped form the browser is back on the page', /httpbin\.org\/forms\/post/.test(submitted.data?.url ?? said), submitted.data?.url);
} else {
    check('httpbin form page opened', false, form.error ?? (form.data?.outline ?? '').slice(0, 300));
}
const local = await act(browser, { goto: 'http://169.254.169.254/latest/meta-data/' });
check('a private address (the cloud metadata service) is refused', /isn't a public website/.test(local.text), local.text);

// Limits: two browsers per store.
const second = await open('https://example.com', 'PHONE');
check('a phone browser opens', !second.error && second.data?.device === 'PHONE', second.error);
const third = await open('https://example.com');
check('a third browser in the store is refused', /already has 2 browsers open/.test(third.text), third.text);
check('closeBrowser closes', (await close(second.data?.session)).data === true);
check('closeBrowser closes the first', (await close(browser)).data === true);
const closed = await act(browser, { scroll: { direction: 'DOWN' } });
check('a closed browser says so', /was closed/.test(closed.text), closed.text);

// The brand kit renders the site in the browser (one page counted and logged), and the public-address guard lets IPv4
// sites through (it once refused every IPv4 address).
const kit = await gql('admin-api', 'query { brandKitFromWebsite(url: "https://example.com") { url name } }', owner.token);
check('brandKitFromWebsite reads a public IPv4 site', kit.data?.brandKitFromWebsite?.url?.startsWith('https://example.com'), JSON.stringify(kit.errors ?? kit.data));

// Search.
if (!skipSearch) {
    const found = await call('query { webSearch(query: "artisan sourdough bakery Toronto", limit: 3) { results { title url content } } }');
    check('webSearch returns results with content', !found.error && (found.data?.results?.length ?? 0) > 0 && found.data.results.every(result => /^https?:\/\//.test(result.url) && result.content), found.error);
    const pictures = await call('query { webSearch(query: "minimal bakery packaging design", kind: IMAGES, limit: 8) { images { number url } sheet { url } } }');
    check('an image search returns numbered pictures and a contact sheet to look at', !pictures.error && (pictures.data?.images?.length ?? 0) > 0 && !!pictures.data?.sheet?.url, pictures.error);
}

// Counted and logged.
const after = { uses: Number(psql(`select count(*) from web_research_use where "channelId" = ${channelId}`)), log: Number(psql(`select count(*) from store_audit_event where "channelId" = ${channelId} and entity = 'WebResearch'`)) };
check('searches and pages opened are counted for the daily limits', after.uses - before.uses === (skipSearch ? 4 : 6), `${after.uses - before.uses} counted`);
check('searches and pages opened are in the activity log, not every click', after.log - before.log === (skipSearch ? 4 : 6), `${after.log - before.log} entries`);
check('the log names the assistant', psql(`select count(*) from store_audit_event where "channelId" = ${channelId} and entity = 'WebResearch' and source = 'assistant' and "createdAt" > now() - interval '10 minutes'`) !== '0');

console.log(failures ? `\n${failures} check(s) failed` : '\nAll web research checks passed');
process.exit(failures ? 1 : 0);
