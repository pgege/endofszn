#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const key = process.env.COMMERCE_INTERNAL_KEY ?? '';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(api, query, { token, bearer, variables, headers = {} } = {}) {
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'vendure-token': token } : {}),
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
            ...headers,
        },
        body: JSON.stringify({ query, variables }),
    });
    return { body: await res.json(), authToken: res.headers.get('vendure-auth-token') };
}

const errorOf = body => body.errors?.[0]?.message ?? '';
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `studio-owner-${stamp}@example.com`, givenName: 'Olive', familyName: 'Owner' });
const createStore = async (bearer, name) =>
    (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer })).body.data?.createStore;
const store = await createStore(owner.token, `Studio Shop ${stamp % 10000}`);
const asOwner = (query, variables) => gql('admin-api', query, { token: store.token, bearer: owner.token, variables }).then(result => result.body);
check('an owner with a store', !!store?.code);

const DESIGN_FIELDS = 'id name status headVersion draftTree kitVersion';
const created = await asOwner(`mutation($brand: StudioBrandInput) { createStudioDesign(name: "Main", brand: $brand) { ${DESIGN_FIELDS} } }`, { brand: { primary: '#7C2D12' } });
const design = created.data?.createStudioDesign;
check('the owner starts a design from the template', design?.status === 'active' && design.headVersion === 1, errorOf(created));
const id = design?.id;

check('the store lists the design', (await asOwner(`{ studioDesigns { ${DESIGN_FIELDS} } }`)).data?.studioDesigns?.some(item => item.id === id));
const renamed = await asOwner(`mutation($id: String!) { renameStudioDesign(id: $id, name: "Main site") { name } }`, { id });
check('the design is renamed', renamed.data?.renameStudioDesign?.name === 'Main site', errorOf(renamed));

const files = (await asOwner('query($id: String!) { storeDesignFiles(design: $id) { tree files { path hash } protected } }', { id })).data?.storeDesignFiles;
const hero = files?.files.find(file => file.path === 'app/blocks/Hero.tsx');
check('the Code tab lists the files and the protected ones', !!hero && files.protected.length > 0, `${files?.files.length} files, ${files?.protected.length} protected`);
const heroFile = (await asOwner('query($id: String!, $path: String!) { storeDesignFile(design: $id, path: $path) { hash text } }', { id, path: hero?.path })).data?.storeDesignFile;
check('a file opens with its text', heroFile?.hash === hero?.hash && heroFile.text.includes('export'));

const SAVE = `mutation($id: String!, $files: [StoreDesignFileInput!]!, $message: String) {
    saveStoreDesignFiles(design: $id, files: $files, message: $message) {
        version { number author { kind name } } conflicts changed deleted diagnostics { kind file message } preview { status } draftTree
    }
}`;
const edited = heroFile.text.replace('tracking-tight', 'tracking-tighter');
const saved = await asOwner(SAVE, { id, files: [{ path: hero.path, contents: edited, baseHash: hero.hash }], message: 'Tighter hero heading' });
const save = saved.data?.saveStoreDesignFiles;
check('a save makes a version, as the owner', save?.version?.number === 2 && save.version.author.kind === 'person' && save.version.author.name.startsWith('Olive'), errorOf(saved) || JSON.stringify(save?.version));
check('the save reports the changed file and no errors', save?.changed?.includes(hero.path) && save.diagnostics.length === 0, JSON.stringify(save?.diagnostics));
const stale = (await asOwner(SAVE, { id, files: [{ path: hero.path, contents: `${edited}\n`, baseHash: hero.hash }] })).data?.saveStoreDesignFiles;
check('a save over a newer change is refused for that file', stale?.conflicts?.includes(hero.path) && !stale.version, JSON.stringify(stale));
const broken = (await asOwner(SAVE, { id, files: [{ path: 'app/lib/price-check.ts', contents: 'export const price: number = "free";\n', baseHash: null }] })).data?.saveStoreDesignFiles;
check('type errors come back with the save', broken?.diagnostics?.some(item => item.kind === 'types' && item.file === 'app/lib/price-check.ts'), JSON.stringify(broken?.diagnostics));
const priceCheck = (await asOwner('query($id: String!) { storeDesignFiles(design: $id) { files { path hash } } }', { id })).data?.storeDesignFiles?.files.find(file => file.path === 'app/lib/price-check.ts');
const removed = (await asOwner(SAVE, { id, files: [{ path: 'app/lib/price-check.ts', contents: null, baseHash: priceCheck?.hash }] })).data?.saveStoreDesignFiles;
check('a save can delete a file', removed?.deleted?.includes('app/lib/price-check.ts') && removed.version?.number === 4, JSON.stringify(removed));

const formatted = await asOwner('mutation($id: String!) { formatStoreDesignFile(design: $id, path: "app/lib/x.ts", text: "const  a = {b:1}") }', { id });
check('format runs the design’s Prettier', formatted.data?.formatStoreDesignFile === 'const a = { b: 1 };\n', errorOf(formatted) || JSON.stringify(formatted.data));

const versions = (await asOwner('query($id: String!) { studioDesignVersions(design: $id) { number message author { kind name } } }', { id })).data?.studioDesignVersions;
check('versions list newest first with their authors', versions?.[0]?.number === 4 && versions.at(-1)?.number === 1 && versions[0].author.kind === 'person', versions?.map(version => version.number).join(','));
const restored = await asOwner('mutation($id: String!) { restoreStudioDesignVersion(design: $id, version: 1) { number message } }', { id });
check('restoring version 1 makes a new version', restored.data?.restoreStudioDesignVersion?.number > versions?.[0]?.number, errorOf(restored));

const preview = (await asOwner('query($id: String!) { studioDesignPreview(design: $id) { url expiresAt tree } }', { id })).data?.studioDesignPreview;
const token = preview?.url.match(/\/d\/[^/]+\/([^/]+)\//)?.[1];
check('a preview link for the draft', !!token && preview.url.includes(`/d/${id}/`) && preview.tree === null, preview?.url?.replace(token ?? '', '<token>'));

const CONTENT = 'draft draftRevision published publishedRevision revisions { number source author }';
const content1 = await asOwner(`mutation($id: String!, $values: JSON!) { updateStudioDesignContent(design: $id, values: $values, baseRevision: 0, message: "First words") { ${CONTENT} } }`, {
    id,
    values: { hero: { headline: 'Draft one' } },
});
check('content saves as revision 1', content1.data?.updateStudioDesignContent?.draftRevision === 1 && content1.data.updateStudioDesignContent.revisions[0].author?.startsWith('Olive'), errorOf(content1));
const conflicted = await asOwner('mutation($id: String!) { updateStudioDesignContent(design: $id, values: {}, baseRevision: 0) { draftRevision } }', { id });
check('a content save over a newer revision is refused', /changed since revision 0/.test(errorOf(conflicted)), errorOf(conflicted));
const published = await asOwner(`mutation($id: String!) { publishStudioDesignContent(design: $id) { ${CONTENT} } }`, { id });
check('the content is published', published.data?.publishStudioDesignContent?.publishedRevision === 1, errorOf(published));
await asOwner('mutation($id: String!, $values: JSON!) { updateStudioDesignContent(design: $id, values: $values, baseRevision: 1) { draftRevision } }', { id, values: { hero: { headline: 'Draft two' } } });

const SHOP_CONTENT = 'query($id: String) { storefrontContent(design: $id) }';
const live = (await gql('shop-api', SHOP_CONTENT, { token: store.token, variables: { id } })).body.data?.storefrontContent;
check('shoppers get the published content', live?.hero?.headline === 'Draft one', JSON.stringify(live));
const draft = (await gql('shop-api', SHOP_CONTENT, { token: store.token, variables: { id }, headers: { 'x-endofszn-preview': token } })).body.data?.storefrontContent;
check('the design’s preview gets the draft', draft?.hero?.headline === 'Draft two', JSON.stringify(draft));
const forged = (await gql('shop-api', SHOP_CONTENT, { token: store.token, variables: { id }, headers: { 'x-endofszn-preview': `${token?.split('.')[0]}.forged` } })).body.data?.storefrontContent;
check('a forged preview token gets the published content', forged?.hero?.headline === 'Draft one', JSON.stringify(forged));

const product = (await asOwner('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', { input: { translations: [{ languageCode: 'en', name: 'Tote', slug: `tote-${stamp}`, description: '' }] } })).data?.createProduct;
const variant = (
    await asOwner('mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }', {
        input: [{ productId: product?.id, sku: `TOTE-${stamp}`, price: 2500, stockOnHand: 50, translations: [{ languageCode: 'en', name: 'Tote' }] }],
    })
).data?.createProductVariants?.[0]?.id;
let session;
const previewShop = async (query, variables) => {
    const result = await gql('shop-api', query, { token: store.token, bearer: session, variables, headers: { 'x-endofszn-preview': token } });
    session = result.authToken ?? session;
    return result.body;
};
const added = await previewShop(`mutation { addItemToOrder(productVariantId: "${variant}", quantity: 1) { __typename ... on Order { id code } } }`);
check('a preview adds to its own cart', added.data?.addItemToOrder?.__typename === 'Order', errorOf(added));
await previewShop('mutation($input: CreateCustomerInput!) { setCustomerForOrder(input: $input) { __typename } }', { input: { emailAddress: `preview-${stamp}@example.com`, firstName: 'Pre', lastName: 'View' } });
await previewShop('mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { __typename } }', {
    input: { fullName: 'Pre View', streetLine1: '1 Main St', city: 'Springfield', postalCode: '12345', countryCode: 'US', province: 'NY' },
});
const shippingId = (await previewShop('{ eligibleShippingMethods { id } }')).data?.eligibleShippingMethods?.[0]?.id;
await previewShop(`mutation { setOrderShippingMethod(shippingMethodId: ["${shippingId}"]) { __typename } }`);
const toPayment = (await previewShop('mutation { transitionOrderToState(state: "ArrangingPayment") { __typename ... on OrderStateTransitionError { message transitionError } } }')).data?.transitionOrderToState;
check('a preview cart stops before payment', /preview/i.test(toPayment?.transitionError ?? ''), JSON.stringify(toPayment));
await new Promise(resolve => setTimeout(resolve, 500));
check('the preview cart is marked with its design', psql(`SELECT "customFieldsPreviewdesign" FROM "order" WHERE id = ${Number(added.data?.addItemToOrder?.id)}`) === id);
const eventsBefore = psql(`SELECT count(*) FROM storefront_event WHERE "channelId" = ${Number(store.id)}`);
const recorded = await previewShop('mutation($events: [StorefrontEventInput!]!) { recordStorefrontEvents(events: $events) }', {
    events: [{ type: 'PAGE_VIEW', visitorId: `v-${stamp}`, sessionId: `s-${stamp}`, path: "/", device: "phone" }],
});
check('previews are left out of analytics', recorded.data?.recordStorefrontEvents === true && psql(`SELECT count(*) FROM storefront_event WHERE "channelId" = ${Number(store.id)}`) === eventsBefore, errorOf(recorded));

const archive = (await asOwner('query($id: String!) { storeDesignCodeArchive(design: $id) { filename base64 } }', { id })).data?.storeDesignCodeArchive;
check('the code downloads as a zip', archive?.filename === 'main-site.zip' && archive.base64.startsWith('UEsDB'), archive?.filename);
check('the workspace warms up ahead of an edit', (await asOwner('mutation($id: String!) { warmStudioDesign(design: $id, for: code) }', { id })).data?.warmStudioDesign === true);

const ownerId = (await asOwner('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
const internal = await fetch(`${base}/internal/studio/activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': key },
    body: JSON.stringify({ store: store.code, design: id, designName: 'Main site', version: { number: 9, message: 'Builder changes' }, actor: { kind: 'builder', name: 'Builder', personId: ownerId, runId: `run-${stamp}` } }),
});
check('the studio reports the builder’s versions', internal.ok, String(internal.status));
await new Promise(resolve => setTimeout(resolve, 1500));
const activity = (await asOwner('{ storeActivity(options: { take: 50, entity: "StudioDesign" }) { items { source who summary } } }')).data?.storeActivity?.items ?? [];
const summaries = activity.map(item => item.summary);
for (const [label, pattern] of [
    ['creating', /^Created the storefront design Main$/],
    ['renaming', /^Renamed the design Main to Main site$/],
    ['a Code tab save', /^Saved app\/blocks\/Hero\.tsx in Main site as version 2$/],
    ['a restore', /^Restored an older version of Main site/],
    ['a content save', /^Changed the words and pictures of Main site \(revision 1\)$/],
    ['publishing content', /^Published the words and pictures of Main site/],
]) {
    check(`the activity log records ${label}`, summaries.some(summary => pattern.test(summary)), summaries.slice(0, 3).join(' | '));
}
const builderEntry = activity.find(item => item.summary === 'Saved version 9 of Main site: Builder changes');
check('the builder’s version is the assistant’s, on the owner’s behalf', builderEntry?.source === 'assistant' && /^Assistant, on behalf of Olive/.test(builderEntry.who), JSON.stringify(builderEntry));

const staffEmail = `studio-staff-${stamp}@example.com`;
await asOwner('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: staffEmail, role: 'STAFF' } });
const staff = await signInWithTestIssuer({ api: 'admin-api', email: staffEmail, givenName: 'Stan' });
const asStaff = (query, variables) => gql('admin-api', query, { token: store.token, bearer: staff.token, variables }).then(result => result.body);
check('staff see the designs', (await asStaff(`{ studioDesigns { id } }`)).data?.studioDesigns?.some(item => item.id === id));
check('staff see the versions', (await asStaff('query($id: String!) { studioDesignVersions(design: $id) { number } }', { id })).data?.studioDesignVersions?.length > 0);
check('staff see the preview', !!(await asStaff('query($id: String!) { studioDesignPreview(design: $id) { url } }', { id })).data?.studioDesignPreview?.url);
check('staff see the content', (await asStaff('query($id: String!) { studioDesignContent(design: $id) { draftRevision } }', { id })).data?.studioDesignContent?.draftRevision === 2);
for (const [label, query] of [
    ['the file list', 'query($id: String!) { storeDesignFiles(design: $id) { tree } }'],
    ['a file', 'query($id: String!) { storeDesignFile(design: $id, path: "app/root.tsx") { text } }'],
    ['the code download', 'query($id: String!) { storeDesignCodeArchive(design: $id) { filename } }'],
    ['saving files', 'mutation($id: String!) { saveStoreDesignFiles(design: $id, files: [{ path: "app/x.ts", contents: "x" }]) { conflicts } }'],
    ['content changes', 'mutation($id: String!) { updateStudioDesignContent(design: $id, values: {}) { draftRevision } }'],
    ['publishing content', 'mutation($id: String!) { publishStudioDesignContent(design: $id) { draftRevision } }'],
    ['renaming', 'mutation($id: String!) { renameStudioDesign(id: $id, name: "Mine") { name } }'],
    ['restoring', 'mutation($id: String!) { restoreStudioDesignVersion(design: $id, version: 1) { number } }'],
]) {
    check(`staff are refused ${label}`, forbidden(await asStaff(query, { id })));
}
check('staff are refused new designs', forbidden(await asStaff('mutation { createStudioDesign(name: "Mine") { id } }')));

const stranger = await signInWithTestIssuer({ api: 'admin-api', email: `studio-stranger-${stamp}@example.com`, givenName: 'Sid' });
const elsewhere = await createStore(stranger.token, `Elsewhere ${stamp % 10000}`);
const asStranger = (query, variables) => gql('admin-api', query, { token: elsewhere.token, bearer: stranger.token, variables }).then(result => result.body);
check("another store's owner can't find the design", (await asStranger('query($id: String!) { studioDesign(id: $id) { id } }', { id })).data?.studioDesign === null);
check("another store's owner can't read its code", /no such design|not found/i.test(errorOf(await asStranger('query($id: String!) { storeDesignFiles(design: $id) { tree } }', { id }))));
check("another store's owner can't change its content", /no such design|not found/i.test(errorOf(await asStranger('mutation($id: String!) { updateStudioDesignContent(design: $id, values: {}) { draftRevision } }', { id }))));
check("another store's shoppers don't get its content", (await gql('shop-api', SHOP_CONTENT, { token: elsewhere.token, variables: { id }, headers: { 'x-endofszn-preview': token } })).body.data?.storefrontContent === null);

const archived = await asOwner('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id });
check('archiving hides the design', archived.data?.archiveStudioDesign?.status === 'archived' && !(await asOwner('{ studioDesigns { id } }')).data?.studioDesigns?.some(item => item.id === id));
check('and it can come back', (await asOwner('mutation($id: String!) { unarchiveStudioDesign(id: $id) { status } }', { id })).data?.unarchiveStudioDesign?.status === 'active');

console.log(failures ? `\n${failures} check(s) failed` : '\nAll studio checks passed');
process.exit(failures ? 1 : 0);
