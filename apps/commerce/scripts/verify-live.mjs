#!/usr/bin/env node
import { mintIdToken, signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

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

function listen(token, bearer) {
    const controller = new AbortController();
    const events = [];
    const opened = fetch(`${base}/api/commerce/events/admin?vendure-token=${token}`, {
        headers: { authorization: `Bearer ${bearer}`, accept: 'text/event-stream' },
        signal: controller.signal,
    }).then(async res => {
        if (!res.ok) return res.status;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        (async () => {
            for (;;) {
                const { value, done } = await reader.read().catch(() => ({ done: true }));
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                for (const frame of buffer.split('\n\n').slice(0, -1)) {
                    const type = frame.match(/^event: (.*)$/m)?.[1];
                    const data = frame.match(/^data: (.*)$/m)?.[1];
                    if (type) events.push({ type, data: data ? JSON.parse(data).data : undefined });
                }
                buffer = buffer.slice(buffer.lastIndexOf('\n\n') + 2);
            }
        })();
        return res.status;
    });
    return { events, opened, stop: () => controller.abort() };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const owner = await signInWithTestIssuer({ api: 'admin-api', email: `live-owner-${stamp}@example.com`, givenName: 'Lena', familyName: 'Live' });
const store = (await gql('mutation { createStore(input: { name: "Live Test", locale: "en-US" }) { code token } }', { bearer: owner.token })).data?.createStore;
const asOwner = (query, variables) => gql(query, { token: store.token, bearer: owner.token, variables });

const stream = listen(store.token, owner.token);
check('a store owner opens the admin stream', (await stream.opened) === 200);
const northAdmin = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const foreign = listen(store.token, northAdmin.token);
check("another store's admin can't open it", (await foreign.opened) === 403);
foreign.stop();
const north = await (await fetch(`${base}/api/commerce/storefront?store=northside`)).json();
const shopper = await signInWithTestIssuer({ channelToken: north.token, email: `live-shopper-${stamp}@example.com` });
const shopperStream = listen(north.token, shopper.token);
check("a shopper can't open the admin stream", (await shopperStream.opened) === 403);
shopperStream.stop();
await sleep(300);
check('the stream opens with ready', stream.events.some(event => event.type === 'ready'));

const product = (await asOwner('mutation($i: CreateProductInput!) { createProduct(input: $i) { id } }', {
    i: { translations: [{ languageCode: 'en', name: 'Live Cap', slug: `live-cap-${stamp}`, description: '' }] },
})).data?.createProduct;
const variant = (await asOwner('mutation($i: [CreateProductVariantInput!]!) { createProductVariants(input: $i) { id } }', {
    i: [{ productId: product?.id, sku: `LIVE-${stamp}`, price: 1000, stockOnHand: 3, translations: [{ languageCode: 'en', name: 'Cap' }] }],
})).data?.createProductVariants?.[0];
await asOwner('mutation($i: [UpdateProductVariantInput!]!) { updateProductVariants(input: $i) { id } }', { i: [{ id: variant?.id, price: 1100 }] });
await sleep(2500);
const catalog = stream.events.filter(event => event.type === 'catalog.updated');
check('catalog changes reach the team', catalog.length > 0 && catalog.some(event => event.data?.changes?.includes('price')), JSON.stringify(catalog.at(-1)?.data?.changes));
check('the event names the person who made it', catalog.at(-1)?.data?.actor?.kind === 'person' && catalog.at(-1)?.data?.actor?.name === 'Lena Live');

await asOwner('mutation { updateStoreProfile(input: { name: "Live Test Renamed" }) { name } }');
await asOwner(`mutation { inviteStoreMember(input: { emailAddress: "live-staff-${stamp}@example.com", role: STAFF }) { id } }`);
await sleep(800);
check('store changes reach the team', stream.events.some(event => event.type === 'store.updated' && event.data?.changes?.includes('name')));
check('team changes reach the team', stream.events.some(event => event.type === 'team.updated'));

const adminId = (await asOwner('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
const conversation = `admin:${adminId}:live-${stamp}`;
const assistant = (
    await (
        await fetch(`${base}/internal/assistant-sessions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            body: JSON.stringify({ session: owner.token, actor: 'merchant-assistant', conversation, store: store.token }),
        })
    ).json()
).token;
const PRICE = 'mutation($i: [UpdateProductVariantInput!]!) { updateProductVariants(input: $i) { id price } }';
const asked = await gql(PRICE, { token: store.token, bearer: assistant, variables: { i: [{ id: variant?.id, price: 1300 }] } });
const request = asked.errors?.[0]?.extensions?.approval?.request;
await fetch(`${base}/internal/approvals/${request}/decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
    body: JSON.stringify({ owner: `admin:${adminId}`, conversation, decision: 'approved', scope: 'once' }),
});
await gql(PRICE, { token: store.token, bearer: assistant, variables: { i: [{ id: variant?.id, price: 1300 }] } });
await sleep(2500);
const byAssistant = stream.events.filter(event => event.type === 'catalog.updated').at(-1);
check('an assistant change says the assistant made it, for whom', byAssistant?.data?.actor?.kind === 'assistant' && byAssistant.data.actor.name === 'Lena Live');

const design = (await asOwner('mutation { createStudioDesign(name: "Live design") { id } }')).data?.createStudioDesign?.id;
const hero = (await asOwner('query($id: String!) { studioDesignFile(design: $id, path: "app/blocks/Hero.tsx") { hash text } }', { id: design })).data?.studioDesignFile;
await asOwner('mutation($id: String!, $files: [StudioDesignFileInput!]!) { saveStudioDesignFiles(design: $id, files: $files) { version { number } } }', {
    id: design,
    files: [{ path: 'app/blocks/Hero.tsx', contents: `${hero?.text ?? ''}\n`, baseHash: hero?.hash }],
});
const runId = `live-run-${stamp}`;
const studio = (query, variables) =>
    fetch(`${process.env.STUDIO_URL ?? 'http://localhost:3105'}/internal/studio/graphql`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
            'x-studio-store': store.code,
            'x-studio-principal': Buffer.from(JSON.stringify({ kind: 'assistant', name: 'Assistant', runId, actingFor: 'Lena Live' })).toString('base64url'),
        },
        body: JSON.stringify({ query, variables }),
    }).then(response => response.json());
await studio('mutation($design: String!) { runStudioCommand(design: $design, command: "echo \'export const live = 1;\' > app/live.ts") { changed } }', { design });
await studio('mutation { endStudioRun(outcome: "finished") { version { number } } }');
await sleep(1500);
const versions = stream.events.filter(event => event.type === 'studio.version' && event.data?.design === design);
check('new design versions reach the team, with the run that made them', versions.length >= 2 && versions.some(event => event.data.run === runId), JSON.stringify(versions.map(event => event.data)));
const runVersions = (await asOwner('query($runs: [String!]!) { studioRunVersions(runs: $runs) { design designName version { number message } } }', { runs: [runId] })).data?.studioRunVersions;
check("a run's versions are found by its run through the Admin API", runVersions?.length === 1 && runVersions[0].design === design && runVersions[0].designName === 'Live design', JSON.stringify(runVersions));
await asOwner('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design });

stream.stop();

async function sessionCookie(api, claims, channelToken) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(channelToken ? { 'vendure-token': channelToken } : {}) },
        body: JSON.stringify({
            query: 'mutation($t: String!) { authenticate(input: { oidc: { idToken: $t } }) { __typename } }',
            variables: { t: await mintIdToken(claims) },
        }),
    });
    return res.headers
        .getSetCookie()
        .map(cookie => cookie.split(';')[0])
        .join('; ');
}

async function streamStatus(path, cookie) {
    const res = await fetch(`${base}${path}`, { headers: { cookie, accept: 'text/event-stream' }, signal: AbortSignal.timeout(5000) });
    await res.body?.cancel();
    return res.status;
}

const ownerCookie = await sessionCookie('admin-api', { audience: 'merchant', email: `live-owner-${stamp}@example.com`, givenName: 'Lena', familyName: 'Live' });
check('the admin stream accepts the dashboard session cookie', (await streamStatus(`/api/commerce/events/admin?vendure-token=${store.token}`, ownerCookie)) === 200);
const shopperCookie = await sessionCookie('shop-api', { audience: 'shopper', email: `live-cookie-shopper-${stamp}@example.com` }, store.token);
check('the shopper stream accepts the storefront session cookie', (await streamStatus(`/api/commerce/events?vendure-token=${store.token}`, shopperCookie)) === 200);

console.log(failures ? `${failures} live update check(s) failed` : 'All live update checks passed');
process.exit(failures ? 1 : 0);
