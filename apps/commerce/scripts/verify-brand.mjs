#!/usr/bin/env node
import { chromium } from 'playwright-core';
import { mintIdToken, signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const adminOrigin = (process.env.ADMIN_ORIGIN ?? 'http://admin.localhost:4210').replace(/\/+$/, '');
const checkoutOrigin = (process.env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4210').replace(/\/+$/, '');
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
const forbidden = body => body.errors?.some(e => e.extensions?.code === 'FORBIDDEN') ?? false;
const BRAND = 'logo { id preview } primary accent headingFont bodyFont radius';
const UPDATE = `mutation($input: UpdateStoreBrandInput!) { updateStoreBrand(input: $input) { ${BRAND} } }`;
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const createStore = async (bearer, name) => (await gql('admin-api', `mutation { createStore(input: { name: "${name}", locale: "en-US" }) { id code token } }`, { bearer })).data?.createStore;
const uploadLogo = async (store, bearer) => {
    const body = new FormData();
    body.set('operations', JSON.stringify({ query: 'mutation($input: [CreateAssetInput!]!) { createAssets(input: $input) { ... on Asset { id } } }', variables: { input: [{ file: null }] } }));
    body.set('map', JSON.stringify({ 0: ['variables.input.0.file'] }));
    body.set('0', new Blob([PHOTO], { type: 'image/png' }), `logo-${stamp}.png`);
    const res = await fetch(`${base}/admin-api`, { method: 'POST', headers: { 'vendure-token': store.token, authorization: `Bearer ${bearer}`, 'apollo-require-preflight': 'true' }, body });
    return (await res.json()).data?.createAssets?.[0]?.id;
};

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `brand-owner-${stamp}@example.com`, givenName: 'Bree', familyName: 'Owner' });
const store = await createStore(owner.token, `Brand Shop ${stamp % 10000}`);
const asOwner = (query, variables) => gql('admin-api', query, { token: store.token, bearer: owner.token, variables });
check('an owner with a store', !!store?.code);

const fresh = (await asOwner(`{ storeBrand { ${BRAND} } }`)).data?.storeBrand;
check("a new store's brand is empty, so the standard look applies", fresh && Object.values(fresh).every(value => value === null), JSON.stringify(fresh));

const logoId = await uploadLogo(store, owner.token);
const saved = await asOwner(UPDATE, { input: { primary: '#1D4ED8', accent: '#F59E0B', headingFont: 'Georgia', radius: '6px', logoId } });
const brand = saved.data?.updateStoreBrand;
check('the owner sets the logo, colours, heading font and corners', brand?.primary === '#1D4ED8' && brand.headingFont === 'Georgia' && brand.radius === '6px' && brand.logo?.id === logoId, errorOf(saved));
check('fields left out keep their value', brand?.bodyFont === null && brand?.accent === '#F59E0B');
const cleared = (await asOwner(UPDATE, { input: { accent: null } })).data?.updateStoreBrand;
check('null clears a field and keeps the rest', cleared?.accent === null && cleared.primary === '#1D4ED8' && cleared.logo?.id === logoId);
for (const [label, input, pattern] of [
    ['a colour that is not hex', { primary: 'blue' }, /six-digit hex/],
    ['corners over 24px', { radius: '30px' }, /up to 24px/],
    ['a font the storefront does not ship', { bodyFont: 'Comic Sans' }, /bodyFont/],
]) {
    check(`${label} is refused`, pattern.test(errorOf(await asOwner(UPDATE, { input }))));
}

const shopBrand = (await gql('shop-api', `{ storefrontBrand { ${BRAND} } }`, { token: store.token })).data?.storefrontBrand;
check("the Shop API gives shoppers the store's brand", shopBrand?.primary === '#1D4ED8' && !!shopBrand.logo?.preview);

const otherOwner = await signInWithTestIssuer({ api: 'admin-api', email: `brand-other-${stamp}@example.com`, givenName: 'Otto' });
const other = await createStore(otherOwner.token, `Other Brand ${stamp % 10000}`);
const otherLogo = await uploadLogo(other, otherOwner.token);
check("another store's picture can't be the logo", /isn't in the store's Assets/.test(errorOf(await asOwner(UPDATE, { input: { logoId: otherLogo } }))));
check("another store's brand is its own", (await gql('shop-api', '{ storefrontBrand { primary } }', { token: other.token })).data?.storefrontBrand?.primary === null);

const staffEmail = `brand-staff-${stamp}@example.com`;
await asOwner('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: staffEmail, role: 'STAFF' } });
const staff = await signInWithTestIssuer({ api: 'admin-api', email: staffEmail, givenName: 'Stu' });
const asStaff = (query, variables) => gql('admin-api', query, { token: store.token, bearer: staff.token, variables });
check('staff see the brand', (await asStaff('{ storeBrand { primary } }')).data?.storeBrand?.primary === '#1D4ED8');
check("staff can't change it", forbidden(await asStaff(UPDATE, { input: { primary: '#000000' } })));
check("staff can't add pictures from the web", forbidden(await asStaff('mutation { importAssetFromUrl(url: "https://example.com/a.png") { id } }')));

check('importing a picture from a private address is refused', /public|address|allowed/i.test(errorOf(await asOwner('mutation { importAssetFromUrl(url: "http://127.0.0.1:3101/a.png") { id } }'))));
check('reading a brand from a private address is refused', /public|address|allowed/i.test(errorOf(await asOwner('{ brandKitFromWebsite(url: "http://localhost:3101/") { url } }'))));

let summaries = [];
for (let attempt = 0; attempt < 20 && !summaries.length; attempt++) {
    summaries = ((await asOwner('{ storeActivity(options: { take: 20, entity: "StoreBrand" }) { items { summary } } }')).data?.storeActivity?.items ?? []).map(item => item.summary);
    if (!summaries.length) await new Promise(resolve => setTimeout(resolve, 250));
}
check('the activity log records brand changes', summaries.some(summary => /^Changed the store's brand: .*primary colour.*heading font.*corner radius.*logo/.test(summary)), summaries.join(' | '));

const design = (await asOwner('mutation { createStudioDesign(name: "From the brand") { id } }')).data?.createStudioDesign;
const notes = (await asOwner('query($id: String!) { studioDesignFile(design: $id, path: "DESIGN.md") { text } }', { id: design?.id })).data?.studioDesignFile?.text ?? '';
const css = (await asOwner('query($id: String!) { studioDesignFile(design: $id, path: "app/styles/app.css") { text } }', { id: design?.id })).data?.studioDesignFile?.text ?? '';
check("a new studio design starts from the store's brand", /primary #1D4ED8/.test(notes) && /Georgia for headings/.test(notes) && /--radius:\s*0\.375rem/.test(css), notes.match(/Seeded[^\n]*/)?.[0]);
if (design?.id) await asOwner('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id });

const profile = (await asOwner('{ storeProfile { storefrontUrl } }')).data?.storeProfile;
const browser = await chromium.launch();
try {
    const page = await browser.newPage({ colorScheme: 'light' });
    const themed = async url => {
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--primary') !== '', null, { timeout: 30_000 }).catch(() => undefined);
        return page.evaluate(() => ({
            primary: document.documentElement.style.getPropertyValue('--primary'),
            radius: document.documentElement.style.getPropertyValue('--radius'),
            heading: document.documentElement.style.getPropertyValue('--font-heading'),
        }));
    };
    const storefront = await themed(profile.storefrontUrl);
    check('the standard storefront wears the brand', storefront.primary === '#1D4ED8' && storefront.radius === '6px' && /Georgia/.test(storefront.heading), JSON.stringify(storefront));
    const logoShown = await page.locator(`header img[alt]`).first().evaluate(image => image.src.includes('/media/') || image.src.includes('/assets/')).catch(() => false);
    check('with the logo in the header', logoShown);
    const checkout = await themed(`${checkoutOrigin}/${store.code}/orders/find`);
    check('the checkout pages wear the brand', checkout.primary === '#1D4ED8' && checkout.radius === '6px', JSON.stringify(checkout));

    const dashboard = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    await dashboard.goto(`${adminOrigin}/dashboard/open-source-licences.json`);
    const idToken = await mintIdToken({ audience: 'merchant', email: `brand-owner-${stamp}@example.com`, givenName: 'Bree' });
    await dashboard.evaluate(
        async ({ idToken, code }) => {
            const response = await fetch('/admin-api', {
                method: 'POST',
                credentials: 'include',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ query: 'mutation($t: String!) { authenticate(input: { oidc: { idToken: $t } }) { ... on CurrentUser { channels { id code token } } } }', variables: { t: idToken } }),
            });
            const found = (await response.json()).data?.authenticate?.channels?.find(item => item.code === code);
            const settings = JSON.parse(localStorage.getItem('vendure-user-settings') || '{}');
            localStorage.setItem('vendure-user-settings', JSON.stringify({ ...settings, activeChannelId: found.id }));
            localStorage.setItem('vendure-selected-channel-token', found.token);
        },
        { idToken, code: store.code },
    );
    await dashboard.goto(`${adminOrigin}/dashboard/brand`);
    const primaryField = dashboard.locator('#brand-primary');
    await primaryField.waitFor({ timeout: 60_000 });
    check('Settings > Brand shows the saved brand', (await primaryField.inputValue()) === '#1D4ED8' && (await dashboard.getByRole('button', { name: 'Choose from Assets' }).isVisible()));
    await primaryField.fill('#0F766E');
    await dashboard.getByRole('button', { name: 'Save', exact: true }).click();
    await dashboard.getByText('Brand saved').waitFor({ timeout: 20_000 });
    check('and saves a change made there', (await asOwner('{ storeBrand { primary } }')).data?.storeBrand?.primary === '#0F766E');
} finally {
    await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll brand checks passed');
process.exit(failures ? 1 : 0);
