#!/usr/bin/env node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const review = process.env.REVIEW_URL ?? 'http://localhost:3104';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}

async function admin(query, variables, token, bearer) {
  const res = await fetch(`${commerce}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), authorization: `Bearer ${bearer}` },
    body: JSON.stringify({ query, variables }),
  });
  return (await res.json()).data;
}

const client = new Client({ name: 'verify-review', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${review}/api/agent/review/mcp`)));
const call = async (name, args) => client.callTool({ name, arguments: args });
const json = result => JSON.parse(result.content?.[0]?.text ?? '{}');

const { tools } = await client.listTools();
check(
  'the review tools are listed, read-only',
  ['audit_page', 'capture_page'].every(name => tools.find(tool => tool.name === name)?.annotations?.readOnlyHint === true),
);

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `review-owner-${stamp}@example.com`, givenName: 'Rae' });
const store = (await admin(`mutation { createStore(input: { name: "Review Co ${stamp % 10000}", locale: "en-US" }) { id code token storefrontUrl } }`, {}, undefined, owner.token))
  .createStore;
const document = {
  tokens: { color: { primary: { $value: '#1D4ED8' } } },
  footer: { links: [{ label: 'Our story', link: '/pages/story' }, { label: 'Gone', link: '/pages/gone' }] },
  templates: { home: { sections: [{ id: 'hero', type: 'hero', settings: { heading: 'Hello', buttonLabel: 'Shop', buttonLink: '/shop' } }] } },
  pages: [{ slug: 'story', title: 'Our story', sections: [{ id: 'story', type: 'rich-text', settings: { text: 'Once upon a time.' } }] }],
};
await admin('mutation($input: UpdateStoreDesignDraftInput!) { updateStoreDesignDraft(input: $input) { draft { id } } }', { input: { document } }, store.token, owner.token);
const preview = (await admin('mutation { createDesignPreviewLink { url } }', {}, store.token, owner.token)).createDesignPreviewLink.url;

const live = json(await call('audit_page', { url: `${store.storefrontUrl}/` }));
check('a live page is audited on a phone and a desktop', live.devices?.map(device => device.device).join() === 'mobile,desktop' && live.devices.every(device => device.status === 200));
check(
  'with accessibility, timings and links',
  live.devices.every(device => Array.isArray(device.accessibility) && device.performance.lcpMs >= 0 && typeof device.performance.withinBudget.cls === 'boolean') &&
    typeof live.links.checked === 'number',
  JSON.stringify(live.devices[1]?.performance),
);
const draft = json(await call('audit_page', { url: preview, devices: ['desktop'] }));
check('a draft is audited through its preview link', draft.devices?.[0]?.status === 200 && draft.devices[0].notFound === false);
check(
  "a link to a page that doesn't exist is reported, one that does isn't",
  draft.links.broken.some(link => link.href === '/pages/gone') && !draft.links.broken.some(link => link.href === '/pages/story'),
  JSON.stringify(draft.links),
);
const missing = json(await call('audit_page', { url: `${store.storefrontUrl}/pages/nope`, devices: ['desktop'] }));
check("a page that doesn't exist is flagged", missing.devices?.[0]?.notFound === true);

const shots = await call('capture_page', { url: preview });
const images = (shots.content ?? []).filter(item => item.type === 'image');
check(
  'screenshots come back as pictures for both screens',
  images.length === 2 && images.every(image => image.mimeType === 'image/jpeg' && image.data.length > 1000) && !/preview=[A-Za-z0-9]/.test(shots.content[0].text),
);

for (const [label, url] of [
  ['the Admin API', `${commerce}/admin-api`],
  ['another website', 'https://example.com/'],
  ['a storefront host with credentials', store.storefrontUrl.replace('://', '://user:secret@')],
]) {
  const refused = await call('audit_page', { url });
  check(`${label} can't be reviewed`, refused.isError === true && /Only EndofSzn storefront addresses/.test(refused.content?.[0]?.text ?? ''), refused.content?.[0]?.text);
}
const anonymous = await fetch(`${review}/internal/review/audit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: store.storefrontUrl }) });
check('the internal audit needs the internal key', anonymous.status === 401);

await client.close();
console.log(failures ? `${failures} review check(s) failed` : 'All review checks passed');
process.exit(failures ? 1 : 0);
