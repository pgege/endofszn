#!/usr/bin/env node
import { Queue } from 'bullmq';
import { chromium } from 'playwright-core';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const edgePort = process.env.STUDIO_LOCAL_EDGE_PORT ?? '4400';
const redis = { host: process.env.REDIS_HOST ?? 'localhost', port: Number(process.env.REDIS_PORT ?? 6379) };
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(api, query, { token, bearer, variables } = {}) {
    const res = await fetch(`${commerce}/${api}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(probe, timeoutMs, everyMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const value = await probe();
        if (value || Date.now() > deadline) return value;
        await wait(everyMs);
    }
}

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `deploy-owner-${stamp}@example.com`, givenName: 'Dee' });
const store = (await gql('admin-api', `mutation { createStore(input: { name: "Deploy Goods ${stamp % 10000}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).data?.createStore;
const admin = (query, variables) => gql('admin-api', query, { token: store.token, bearer: owner.token, variables });
const shop = (query, variables) => gql('shop-api', query, { token: store.token, variables });
const address = (await admin('{ storeProfile { address } }')).data?.storeProfile?.address ?? store.code;
const edge = host => `http://${host}.localhost:${edgePort}`;
const addProduct = async (name, slug, price) => {
    const product = (await admin('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', { input: { translations: [{ languageCode: 'en', name, slug, description: `<p>${name}, made to last.</p>` }] } })).data?.createProduct;
    await admin('mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }', {
        input: [{ productId: product?.id, sku: `${slug}-sku`.toUpperCase(), price, stockOnHand: 25, translations: [{ languageCode: 'en', name }] }],
    });
    return product?.id;
};
const searched = slug => until(async () => (await shop('query($slug: String!) { search(input: { term: $slug, groupByProduct: true }) { items { slug } } }', { slug })).data?.search?.items?.some(item => item.slug === slug), 60_000, 1000);
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const uploadPhoto = async name => {
    const body = new FormData();
    body.set('operations', JSON.stringify({ query: 'mutation($input: [CreateAssetInput!]!) { createAssets(input: $input) { ... on Asset { id } } }', variables: { input: [{ file: null }] } }));
    body.set('map', JSON.stringify({ 0: ['variables.input.0.file'] }));
    body.set('0', new Blob([PHOTO], { type: 'image/png' }), name);
    const res = await fetch(`${commerce}/admin-api`, { method: 'POST', headers: { 'vendure-token': store.token, authorization: `Bearer ${owner.token}`, 'apollo-require-preflight': 'true' }, body });
    return (await res.json()).data?.createAssets?.[0]?.id;
};
const photoLoaded = tab =>
    tab
        .waitForFunction(() => [...document.querySelectorAll('img')].some(image => image.src.includes('/media/') && new URL(image.src).origin === location.origin && image.complete && image.naturalWidth > 0), null, { timeout: 20_000 })
        .then(
            () => true,
            () => false,
        );
const tee = `deploy-tee-${stamp}`;
const teeId = await addProduct('Deploy Tee', tee, 3200);
const photo = await uploadPhoto('deploy-tee.png');
await admin('mutation($input: UpdateProductInput!) { updateProduct(input: $input) { id } }', { input: { id: teeId, featuredAssetId: photo, assetIds: [photo] } });
check('the product has a photo', !!photo);
await addProduct('Deploy Cap', `deploy-cap-${stamp}`, 1800);
check('a store with products in its search index', !!(await searched(tee)) && !!(await searched(`deploy-cap-${stamp}`)));

const design = (await admin('mutation { createStudioDesign(name: "Live site") { id headVersion kitVersion } }')).data?.createStudioDesign;
check('a design from the latest template, on kit 1.1 or later', /^1\.(1|[2-9])\.|^[2-9]\./.test(design?.kitVersion ?? '') && design?.headVersion >= 1, JSON.stringify(design));

const DEPLOYMENT = 'id status version summary pages live problems { path problem } warnings { path problem } checks { status }';
const deployments = async () => (await admin(`query($design: String) { studioDeployments(design: $design) { ${DEPLOYMENT} } }`, { design: design.id })).data?.studioDeployments ?? [];
const settled = id => until(async () => (await deployments()).find(item => item.id === id && (item.status === 'ready' || item.status === 'failed')), 20 * 60_000, 5000);

const staffEmail = `deploy-staff-${stamp}@example.com`;
await admin('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: staffEmail, role: 'STAFF' } });
const staff = await signInWithTestIssuer({ api: 'admin-api', email: staffEmail, givenName: 'Sid' });
const asStaff = (query, variables) => gql('admin-api', query, { token: store.token, bearer: staff.token, variables });
const refused = result => /forbidden|not currently authorized|permission/i.test(result.errors?.[0]?.message ?? '');
check('staff are refused deploying', refused(await asStaff('mutation($id: String!) { deployStudioDesign(design: $id) { id } }', { id: design.id })));

const started = (await admin('mutation($id: String!) { deployStudioDesign(design: $id) { id status version } }', { id: design.id })).data?.deployStudioDesign;
check('deploying returns at once, queued', started?.status === 'queued' || started?.status === 'building', JSON.stringify(started));
const first = await settled(started?.id);
check('the deployment builds every page after the checks, the scan and SEO', first?.status === 'ready' && first.pages >= 3 && first.problems.length === 0 && first.checks?.status === 'passed', JSON.stringify(first)?.slice(0, 400));
check('staff see the deployments', (await asStaff('query($id: String) { studioDeployments(design: $id) { id } }', { id: design.id })).data?.studioDeployments?.some(item => item.id === first?.id));
check('staff are refused setting it live', refused(await asStaff('mutation($id: String!) { setLiveStudioDeployment(deployment: $id) { revision } }', { id: first?.id })));

const before = await fetch(`${edge(address)}/`);
check('before going live, the address shows the standard storefront', before.ok && !before.headers.get('x-endofszn-file'));

const routed = (await admin('mutation($id: String!) { setLiveStudioDeployment(deployment: $id) { revision canRollBack url live { id version } previous { id } } }', { id: first?.id })).data?.setLiveStudioDeployment;
check('setting it live routes the address to it', routed?.live?.id === first?.id && routed?.url === edge(address), JSON.stringify(routed));
check('rolling back can return to the standard storefront', routed?.canRollBack === true && routed?.previous === null);

const page = async path => {
    const res = await fetch(`${edge(address)}${path}`);
    return { status: res.status, file: res.headers.get('x-endofszn-file'), html: await res.text() };
};
const home = await page('/');
check('the home page is served from the deployment', home.status === 200 && home.file === `/d/${store.code}/${first?.id}/index.html`, home.file ?? String(home.status));
check('the page carries the deployment for analytics', home.html.includes(`&quot;deployment&quot;:&quot;${first?.id}&quot;`));
check('and its canonical URL on the store address', home.html.includes(`<link rel="canonical" href="${edge(address)}/"/>`));
const product = await page(`/products/${tee}`);
check('product pages are rendered ahead of time, with JSON-LD', product.status === 200 && product.html.includes('Deploy Tee') && product.html.includes('"@type":"Product"'));
const later = await page('/products/not-made-yet');
check('a page not rendered yet gets the app shell, with the store config', later.status === 200 && later.file?.endsWith('/products/not-made-yet/index.html') && later.html.includes('"isSpaMode":true') && later.html.includes('name="endofszn-config"'));
const sitemap = await page('/sitemap.xml');
check('the sitemap lists the pages on the store address', sitemap.status === 200 && sitemap.html.includes(`<loc>${edge(address)}/products/${tee}</loc>`) && !sitemap.html.includes('/cart</loc>'));
check('robots.txt points at the sitemap', (await page('/robots.txt')).html.includes(`Sitemap: ${edge(address)}/sitemap.xml`));
check("deployment files can't be fetched directly", (await fetch(`${edge('checkout')}/d/${store.code}/${first?.id}/index.html`)).status === 404);
const viaEdge = await fetch(`${edge(address)}/shop-api`, { method: 'POST', headers: { 'content-type': 'application/json', 'vendure-token': store.token }, body: JSON.stringify({ query: '{ activeChannel { code } }' }) }).then(res => res.json());
check('the Shop API is reachable on the live address', viaEdge.data?.activeChannel?.code === store.code);
const recorded = await shop('mutation($events: [StorefrontEventInput!]!) { recordStorefrontEvents(events: $events) }', {
    events: [{ type: 'page_view', visitorId: crypto.randomUUID(), sessionId: crypto.randomUUID(), path: '/', device: 'desktop', deploymentId: first?.id }],
});
check('analytics events carry the deployment', recorded.data?.recordStorefrontEvents === true, JSON.stringify(recorded.errors ?? ''));

const browser = await chromium.launch();
try {
    const tab = await browser.newPage();
    const errors = [];
    tab.on('pageerror', error => errors.push(error.message));
    await tab.goto(`${edge(address)}/products/${tee}`, { waitUntil: 'networkidle' });
    await tab.getByRole('button', { name: /^decline/i }).click({ timeout: 5000 }).catch(() => undefined);
    await tab.getByRole('button', { name: /add to (cart|bag)/i }).first().click();
    const added = await tab.waitForFunction(() => /[1-9]/.test([...document.querySelectorAll('button')].find(button => /^cart/i.test(button.getAttribute('aria-label') ?? button.textContent ?? ''))?.getAttribute('aria-label') ?? '') || !!document.querySelector('[role="dialog"]'), null, { timeout: 10_000 }).then(() => true, () => false);
    check('the live page hydrates and adds to the cart through the edge', added && errors.length === 0, errors.join('; '));
    check('the product photo loads on the live site, from the store address', await photoLoaded(tab));
    const preview = (await admin('query($id: String!, $path: String) { studioDesignPreview(design: $id, path: $path) { url } }', { id: design.id, path: `/products/${tee}` })).data?.studioDesignPreview?.url;
    const previewTab = await browser.newPage();
    await previewTab.goto(preview, { waitUntil: 'load' });
    check('the product photo loads in the studio preview', await photoLoaded(previewTab));
    await previewTab.close();
    await tab.goto(`${edge(address)}/products/not-made-yet`, { waitUntil: 'networkidle' });
    const robots = await tab.locator('meta[name="robots"]').getAttribute('content').catch(() => null);
    check('a missing product shows not found with noindex', (await tab.getByText(/not found/i).count()) > 0 && robots === 'noindex', await tab.locator('h1').first().textContent().catch(() => ''));
} finally {
    await browser.close();
}

const queue = new Queue('re-renders', { connection: redis, prefix: 'studio:bull' });
const renderNow = async () => {
    const job = await until(async () => (await queue.getJob(`render-${store.code}-soon`)) ?? null, 30_000, 500);
    await job?.promote().catch(() => undefined);
    return !!job;
};
const renderedAfter = at =>
    until(
        async () => {
            const { data } = await admin('query($design: String) { studioDeployments(design: $design) { id renderedAt } }', { design: design.id });
            const renderedAt = data?.studioDeployments?.find(item => item.id === first?.id)?.renderedAt;
            return renderedAt && new Date(renderedAt).getTime() > at ? renderedAt : null;
        },
        10 * 60_000,
        3000,
    );

const hat = `deploy-hat-${stamp}`;
let mark = Date.now();
const hatId = await addProduct('Deploy Hat', hat, 2400);
await searched(hat);
check('a new product asks for its pages to be rendered again', await renderNow());
check('they are rendered again', !!(await renderedAfter(mark)));
const hatPage = await page(`/products/${hat}`);
check("the new product's page is now rendered ahead of time", hatPage.html.includes('Deploy Hat') && hatPage.html.includes('"@type":"Product"'));
check('and it is in the sitemap', (await page('/sitemap.xml')).html.includes(`/products/${hat}</loc>`));

mark = Date.now();
await admin('mutation($id: ID!) { deleteProduct(id: $id) { result } }', { id: hatId });
await renderNow();
await renderedAfter(mark);
const gone = await page(`/products/${hat}`);
check('a deleted product falls back to the app shell and leaves the sitemap', !gone.html.includes('"@type":"Product"') && !(await page('/sitemap.xml')).html.includes(`/products/${hat}</loc>`));

mark = Date.now();
const content = (await admin('query($id: String!) { studioDesignContent(design: $id) { draftRevision } }', { id: design.id })).data?.studioDesignContent;
await admin('mutation($id: String!, $values: JSON!, $base: Int) { updateStudioDesignContent(design: $id, values: $values, baseRevision: $base) { draftRevision } }', { id: design.id, values: { hero: { headline: 'Rendered again on publish' } }, base: content?.draftRevision ?? 0 });
await admin('mutation($id: String!) { publishStudioDesignContent(design: $id) { publishedRevision } }', { id: design.id });
await renderNow();
await renderedAfter(mark);
check('publishing content renders the live pages again', (await page('/')).html.includes('Rendered again on publish'));

const rolled = (await admin('mutation { rollBackStudioDeployment { live { id } canRollBack previous { id } } }')).data?.rollBackStudioDeployment;
check('rolling back returns to the standard storefront', rolled?.live === null && rolled?.previous?.id === first?.id);
check('and the address shows the standard storefront again', !(await fetch(`${edge(address)}/`)).headers.get('x-endofszn-file'));
const again = (await admin('mutation { rollBackStudioDeployment { live { id } } }')).data?.rollBackStudioDeployment;
check('rolling back again brings the deployment back', again?.live?.id === first?.id && (await page('/')).file?.includes(first?.id));

const files = (await admin('query($id: String!) { storeDesignFiles(design: $id) { files { path hash } } }', { id: design.id })).data?.storeDesignFiles?.files ?? [];
const homeFile = files.find(file => file.path === 'app/routes/home.tsx');
const homeText = (await admin('query($id: String!, $path: String!) { storeDesignFile(design: $id, path: $path) { text } }', { id: design.id, path: 'app/routes/home.tsx' })).data?.storeDesignFile?.text ?? '';
const saved = (await admin('mutation($id: String!, $files: [StoreDesignFileInput!]!) { saveStoreDesignFiles(design: $id, files: $files, message: "A second version") { version { number } } }', {
    id: design.id,
    files: [{ path: 'app/routes/home.tsx', contents: `${homeText}\n`, baseHash: homeFile?.hash }],
})).data?.saveStoreDesignFiles?.version?.number;
const second = await settled((await admin('mutation($id: String!, $version: Int) { deployStudioDesign(design: $id, version: $version) { id } }', { id: design.id, version: saved })).data?.deployStudioDesign?.id);
check('a second version deploys', second?.status === 'ready' && second.version === saved, JSON.stringify(second)?.slice(0, 200));
await admin('mutation($id: String!) { setLiveStudioDeployment(deployment: $id) { revision } }', { id: second?.id });
check('setting it live switches the address', (await page('/')).file?.includes(second?.id));
const back = (await admin('mutation { rollBackStudioDeployment { live { id version } } }')).data?.rollBackStudioDeployment;
check('rolling back returns to the previous deployment', back?.live?.id === first?.id && (await page('/')).file?.includes(first?.id));

const moved = `${address}-new`;
await admin('mutation($input: UpdateStoreProfileInput!) { updateStoreProfile(input: $input) { address } }', { input: { address: moved } });
const followed = await until(async () => (await fetch(`${edge(moved)}/`)).headers.get('x-endofszn-file')?.includes(first?.id), 30_000, 1000);
check('a new store address serves the live deployment', !!followed);
check('and the old address no longer does', !(await fetch(`${edge(address)}/`, { redirect: 'manual' })).headers.get('x-endofszn-file'));

await queue.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll deployment checks passed');
process.exit(failures ? 1 : 0);
