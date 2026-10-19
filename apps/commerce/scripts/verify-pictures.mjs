#!/usr/bin/env node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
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
        headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const errorOf = body => body.errors?.[0]?.message ?? '';
const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();
const near = (actual, expected, tolerance) => Math.abs(actual - expected) / expected <= tolerance;

async function exchange(session, conversation, store) {
    const res = await fetch(`${base}/internal/assistant-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify({ session, actor: 'merchant-assistant', conversation, store }),
    });
    return (await res.json()).token;
}

async function decide(request, body) {
    const res = await fetch(`${base}/internal/approvals/${encodeURIComponent(request ?? 'none')}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify(body),
    });
    return res.status;
}

async function mutate(client, document, variables) {
    const result = await client.callTool({ name: 'run_mutation', arguments: { document, variables } });
    const approval = result.structuredContent?.kaboo_approval;
    if (approval) return { approval };
    const text = result.content?.filter(block => block.type === 'text').map(block => block.text).join('') ?? '';
    const images = result.content?.filter(block => block.type === 'image') ?? [];
    try {
        return { body: JSON.parse(text), images };
    } catch {
        return { error: text, images };
    }
}

async function upload(store, bearer, name, bytes, type) {
    const body = new FormData();
    body.set('operations', JSON.stringify({ query: 'mutation($input: [CreateAssetInput!]!) { createAssets(input: $input) { ... on Asset { id name } } }', variables: { input: [{ file: null }] } }));
    body.set('map', JSON.stringify({ 0: ['variables.input.0.file'] }));
    body.set('0', new Blob([bytes], { type }), name);
    const res = await fetch(`${base}/admin-api`, { method: 'POST', headers: { 'vendure-token': store.token, authorization: `Bearer ${bearer}`, 'apollo-require-preflight': 'true' }, body });
    return (await res.json()).data?.createAssets?.[0];
}

const north = await (await fetch(`${base}/api/commerce/storefront?store=northside`)).json();
const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const asOwner = (query, variables) => gql('admin-api', query, { token: north.token, bearer: owner.token, variables });
const conversation = `admin:verify-pictures-${stamp}`;
const PICTURE = 'file { id name mimeType url } width height copy { url width height mimeType file }';
const EDIT = `mutation($source: PictureSourceInput!, $edit: PictureEdit!, $prompt: String, $find: String, $aspectRatio: String, $c: String) {
    editPicture(source: $source, edit: $edit, prompt: $prompt, find: $find, aspectRatio: $aspectRatio, conversation: $c) { ${PICTURE} }
}`;
const edit = async variables => {
    const body = await asOwner(EDIT, { c: conversation, ...variables });
    return { picture: body.data?.editPicture, error: errorOf(body) };
};
const assetCount = async () => (await asOwner('{ assets(options: { take: 1 }) { totalItems } }')).data?.assets?.totalItems;

const abilities = (await asOwner('{ pictureAbilities { generate edits } }')).data?.pictureAbilities;
check('pictureAbilities lists making and all six edits', abilities?.generate === true && abilities.edits.length === 6, JSON.stringify(abilities));

const photoSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024"><rect width="100%" height="100%" fill="#f4f4f2"/>' +
    '<rect x="230" y="256" width="308" height="512" rx="24" fill="#1d4ed8"/></svg>';
const photo = await sharp(Buffer.from(photoSvg)).jpeg({ quality: 92 }).toBuffer();
const source = await upload(north, owner.token, `picture-check-${stamp}.jpg`, photo, 'image/jpeg');
const product = (
    await asOwner('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', {
        input: { featuredAssetId: source?.id, assetIds: [source?.id], translations: [{ languageCode: 'en', name: `Picture check ${stamp}`, slug: `picture-check-${stamp}`, description: '' }] },
    })
).data?.createProduct;
check('a product with a photo to work on', !!source?.id && !!product?.id);

const before = await assetCount();
const generated = await asOwner(`mutation($c: String!) { generatePicture(prompt: "A soft linen texture in warm sand tones, even studio light", aspectRatio: "16:9", conversation: $c) { ${PICTURE} } }`, {
    c: conversation,
});
const made = generated.data?.generatePicture?.[0];
check('a made picture comes back as a chat file with a copy to look at', !!made?.file?.id && /^data:image\/(jpeg|webp);base64,/.test(made.copy.url) && made.copy.file === made.file.url, errorOf(generated));
check('it has the shape asked for', !!made && near(made.width / made.height, 16 / 9, 0.06), made ? `${made.width}x${made.height}` : '');
check('the copy is at most 1024 px across', !!made && Math.max(made.copy.width, made.copy.height) <= 1024, made ? `${made.copy.width}x${made.copy.height}` : '');
check("nothing is added to the store's Assets", (await assetCount()) === before);
const opened = made ? await fetch(`${base}${made.file.url}`, { headers: { authorization: `Bearer ${owner.token}` } }) : null;
check('the person can open the full picture', !!opened?.ok && /^image\//.test(opened.headers.get('content-type') ?? ''), `${opened?.status}`);

const setting = await edit({ source: { assetId: source?.id }, edit: 'NEW_BACKGROUND', prompt: 'on a light oak table in soft morning light' });
check('a product photo gets a new setting', !!setting.picture && near(setting.picture.width / setting.picture.height, 768 / 1024, 0.05), setting.error || `${setting.picture?.width}x${setting.picture?.height}`);
const recoloured = await edit({ source: { assetId: source?.id }, edit: 'RECOLOR', find: 'the blue shape', prompt: 'bright red' });
check('a product photo is recoloured', !!recoloured.picture?.file?.id, recoloured.error);
const cutout = await edit({ source: { fileId: made?.file?.id }, edit: 'REMOVE_BACKGROUND' });
check('an edit chains from a picture made in the chat', cutout.picture?.file?.mimeType === 'image/webp', cutout.error || cutout.picture?.file?.mimeType);
const wider = await edit({ source: { fileId: made?.file?.id }, edit: 'EXTEND', aspectRatio: '21:9' });
check('a picture is extended to 21:9', !!wider.picture && near(wider.picture.width / wider.picture.height, 21 / 9, 0.03), wider.error || `${wider.picture?.width}x${wider.picture?.height}`);
const larger = await edit({ source: { assetId: source?.id }, edit: 'UPSCALE' });
check('a picture is upscaled', !!larger.picture && larger.picture.width >= 768 * 2, larger.error || `${larger.picture?.width}x${larger.picture?.height}`);
const missing = await edit({ source: { assetId: source?.id }, edit: 'REPLACE', prompt: 'a green vase' });
check('an edit that needs more is refused before it runs', /find is needed/.test(missing.error), missing.error);
check("the store's photo is unchanged", (await asOwner(`{ product(id: "${product?.id}") { featuredAsset { id } } }`)).data?.product?.featuredAsset?.id === source?.id);

const looked = await asOwner(`{ product(id: "${product?.id}") { featuredAsset { picture { url width height file } } } }`);
const copy = looked.data?.product?.featuredAsset?.picture;
check('Asset.picture gives a copy of a store picture', /^data:image\/(jpeg|webp);base64,/.test(copy?.url ?? '') && Math.max(copy.width, copy.height) <= 1024, errorOf(looked));
const five = (await asOwner(`{ ${['a', 'b', 'c', 'd', 'e'].map(alias => `${alias}: asset(id: "${source?.id}") { picture { url } }`).join(' ')} }`)).data ?? {};
const copies = Object.values(five).filter(asset => asset?.picture?.url).length;
check('Asset.picture gives at most 4 copies in one request', copies === 4, `${copies} of 5`);

const token = await exchange(owner.token, conversation, north.token);
const client = new Client({ name: 'verify-pictures', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/agent/mcp/merchant`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
const screenshotsBefore = Number(psql(`SELECT count(*) FROM assistant_file WHERE conversation = '${conversation}' AND origin = 'screenshot'`));
const byAssistant = await mutate(client, `mutation($id: ID!) { editPicture(source: { assetId: $id }, edit: REMOVE_BACKGROUND) { ${PICTURE} } }`, { id: source?.id });
const shown = byAssistant.body?.data?.editPicture;
check("the assistant's edit runs without asking", !byAssistant.approval && !!shown?.file?.id, byAssistant.error ?? JSON.stringify(byAssistant.body?.errors ?? '').slice(0, 200));
check('the assistant sees the edited picture', byAssistant.images?.length === 1 && shown?.copy?.url === '(image 1 below)');
check('the GraphQL tools keep no second copy of it', Number(psql(`SELECT count(*) FROM assistant_file WHERE conversation = '${conversation}' AND origin = 'screenshot'`)) === screenshotsBefore);

const SAVE = 'mutation($id: ID!, $product: ID) { saveAssistantFileAsAsset(id: $id, productId: $product) { id name preview } }';
const asked = await mutate(client, SAVE, { id: setting.picture?.file?.id, product: product?.id });
check('putting a picture on a product waits for approval', asked.approval?.subject?.key === 'store:northside/catalog', asked.approval?.subject?.label ?? asked.error);
const adminId = (await asOwner('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
const decided = await decide(asked.approval?.request, { owner: `admin:${adminId}`, conversation, decision: 'approved', scope: 'once' });
const saved = await mutate(client, SAVE, { id: setting.picture?.file?.id, product: product?.id });
const added = saved.body?.data?.saveAssistantFileAsAsset;
check('once approved, the picture is saved and put on the product in one step', decided === 200 && !!added?.id, saved.error ?? JSON.stringify(saved.body?.errors ?? '').slice(0, 200));
const after = (await asOwner(`{ product(id: "${product?.id}") { featuredAsset { id } assets { id } } }`)).data?.product;
check('the new picture is the main one, and the original is still there', after?.featuredAsset?.id === added?.id && after?.assets?.some(asset => asset.id === source?.id), JSON.stringify(after));

const activity = (await asOwner('{ storeActivity(options: { take: 40 }) { items { entity summary source changes } } }')).data?.storeActivity?.items ?? [];
const entries = activity.filter(item => item.entity === 'Picture');
const named = entries.find(item => /^Made a picture with /.test(item.summary));
check('the activity log records the picture made, with its provider and model', !!named?.changes?.provider?.after && !!named?.changes?.model?.after, named?.summary);
check('the activity log records the edits', entries.some(item => /^Gave a new setting to /.test(item.summary)) && entries.some(item => /^Removed the background of /.test(item.summary) && item.source === 'assistant'));
check('the activity log records the picture added to the product', entries.some(item => /^Added a picture made with .+ to Picture check/.test(item.summary)), entries.map(item => item.summary).join(' | ').slice(0, 300));

const attach = new FormData();
attach.set('operations', JSON.stringify({ query: `mutation($file: Upload!) { uploadAssistantFile(conversation: "${conversation}", file: $file) { id } }`, variables: { file: null } }));
attach.set('map', JSON.stringify({ 0: ['variables.file'] }));
attach.set('0', new Blob([photo], { type: 'image/jpeg' }), 'swatch.jpg');
const attached = await (await fetch(`${base}/admin-api`, { method: 'POST', headers: { 'vendure-token': north.token, authorization: `Bearer ${owner.token}`, 'apollo-require-preflight': 'true' }, body: attach })).json();
check("made pictures don't count as uploads", !!attached.data?.uploadAssistantFile?.id, errorOf(attached));

await client.close();
await asOwner(`mutation { deleteProduct(id: "${product?.id}") { result } }`);
await asOwner('mutation($ids: [ID!]!) { deleteAssets(input: { assetIds: $ids, force: true }) { result } }', { ids: [source?.id, added?.id].filter(Boolean) });

console.log(failures ? `\n${failures} check(s) failed` : '\nAll picture checks passed');
process.exitCode = failures ? 1 : 0;
