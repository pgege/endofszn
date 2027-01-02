#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { mintIdToken, signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const psql = sql => execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', sql], { encoding: 'utf8' }).trim();

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const admin = process.env.ADMIN_URL ?? 'http://admin.localhost:4210';
const store = 'northside';
const email = `admin@${store}.test`;
const WAIT = 240_000;
const SWATCH = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let failures = 0;

let panelText = async () => '';

async function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (ok) return;
    failures++;
    console.log(`      the panel ends with: ${(await panelText()).slice(-600).replace(/\n+/g, ' | ')}`);
}

const storefront = await (await fetch(`${base}/api/commerce/storefront?store=${store}`)).json();
const owner = await signInWithTestIssuer({ api: 'admin-api', email });
async function asOwner(query, variables) {
    const response = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}`, 'vendure-token': storefront.token },
        body: JSON.stringify({ query, variables }),
    });
    return response.json();
}
const newYork = async () => (await asOwner('{ storeTax { rates { region { code } percentage } } }')).data?.storeTax?.rates?.find(rate => rate.region.code === 'US-NY')?.percentage ?? null;
async function uploadAsset(name, bytes) {
    const body = new FormData();
    body.set('operations', JSON.stringify({ query: 'mutation($input: [CreateAssetInput!]!) { createAssets(input: $input) { ... on Asset { id } } }', variables: { input: [{ file: null }] } }));
    body.set('map', JSON.stringify({ 0: ['variables.input.0.file'] }));
    body.set('0', new Blob([bytes], { type: 'image/jpeg' }), name);
    const response = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: { authorization: `Bearer ${owner.token}`, 'vendure-token': storefront.token, 'apollo-require-preflight': 'true' },
        body,
    });
    return (await response.json()).data?.createAssets?.[0]?.id;
}

const browser = await chromium.launch();
let pictureProduct;
try {
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
    const page = await context.newPage();
    await page.goto(`${admin}/dashboard/open-source-licences.json`);
    const idToken = await mintIdToken({ audience: 'merchant', email });
    await page.evaluate(
        async ({ idToken, code }) => {
            const response = await fetch('/admin-api', {
                method: 'POST',
                credentials: 'include',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ query: 'mutation($t: String!) { authenticate(input: { oidc: { idToken: $t } }) { ... on CurrentUser { channels { id code token } } } }', variables: { t: idToken } }),
            });
            const found = (await response.json()).data?.authenticate?.channels?.find(item => item.code === code);
            if (found) {
                const settings = JSON.parse(localStorage.getItem('vendure-user-settings') || '{}');
                localStorage.setItem('vendure-user-settings', JSON.stringify({ ...settings, activeChannelId: found.id }));
                localStorage.setItem('vendure-selected-channel-token', found.token);
            }
        },
        { idToken, code: store },
    );
    await page.goto(`${admin}/dashboard/`);
    const panel = page.getByRole('region', { name: 'Assistant' }).or(page.getByRole('dialog', { name: 'Assistant' }));
    panelText = () => panel.innerText().catch(() => '');
    async function openPanel() {
        await page.getByRole('button', { name: /^Assistant/ }).first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(1500);
        if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Assistant/ }).first().click();
        await panel.waitFor({ timeout: 30_000 });
    }
    await openPanel();
    await panel.getByRole('button', { name: 'New conversation' }).click();

    await panel.getByRole('button', { name: 'Add to your message' }).click();
    const addSearch = page.getByPlaceholder('Search what to add');
    const addMenu = await addSearch.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    await check('the + opens a menu with a search box', addMenu);
    if (addMenu) {
        await addSearch.fill('attach');
        const attach = page.getByRole('option', { name: /^Attach a picture or file/ });
        await check('searching finds Attach a picture or file', await attach.waitFor({ timeout: 5_000 }).then(() => true, () => false));
        const chooser = await Promise.all([page.waitForEvent('filechooser', { timeout: 10_000 }), attach.click({ timeout: 10_000 })]).then(([found]) => found, () => null);
        await check('choosing it opens the file chooser', chooser !== null);
        await chooser?.setFiles({ name: 'swatch.png', mimeType: 'image/png', buffer: Buffer.from(SWATCH, 'base64') });
        const queued = panel.locator('[data-testid="copilot-attachment-queue"] img[alt="swatch.png"]');
        await check('the picked picture waits in the message', await queued.waitFor({ timeout: 20_000 }).then(() => true, () => false));

        // A large file on a slow connection: it goes up in parts straight to storage, with real progress by the input.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 4 * 1024 * 1024, uploadThroughput: 2 * 1024 * 1024 });
        await panel.getByRole('button', { name: 'Add to your message' }).click();
        await addSearch.fill('attach');
        const bigChooser = await Promise.all([page.waitForEvent('filechooser', { timeout: 10_000 }), page.getByRole('option', { name: /^Attach a picture or file/ }).click({ timeout: 10_000 })]).then(
            ([found]) => found,
            () => null,
        );
        const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(20 * 1024 * 1024)]);
        await bigChooser?.setFiles({ name: 'big-menu.pdf', mimeType: 'application/pdf', buffer: big });
        const progress = panel.getByText(/^Uploading big-menu\.pdf$/);
        const shown = await progress.waitFor({ timeout: 15_000 }).then(() => true, () => false);
        const percent = shown ? await panel.getByText(/^\d+% · [\d.]+ of 20 MB$/).first().innerText({ timeout: 5_000 }).catch(() => '') : '';
        await check('a large upload shows its name and progress by the input', shown && /%/.test(percent), percent);
        const moving = await panel
            .getByText(/^([1-9]\d?)% · [\d.]+ of 20 MB$/)
            .first()
            .waitFor({ timeout: 60_000 })
            .then(() => panel.getByText(/^\d+% · [\d.]+ of 20 MB$/).first().innerText().catch(() => ''), () => '');
        await check('the progress moves while it uploads', !!moving, moving);
        const done = await progress.waitFor({ state: 'detached', timeout: 120_000 }).then(() => true, () => false);
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await check('the large file finishes uploading over the slow connection', done);
        await check('the large file waits in the message with its name', await panel.locator('[data-testid="copilot-attachment-queue"]').getByText('big-menu.pdf').first().waitFor({ timeout: 20_000 }).then(() => true, () => false));
    }
    await panel.getByRole('button', { name: 'New conversation' }).click();
    const composer = panel.locator('[contenteditable="true"], textarea').first();

    const sendButton = panel.locator('[data-testid="copilot-send-button"]');
    const running = sendButton.locator('svg.lucide-square');
    async function idle() {
        for (const started = Date.now(); Date.now() - started < WAIT && (await running.count()) > 0; ) await page.waitForTimeout(1000);
    }

    async function send(text) {
        await idle();
        await composer.waitFor({ timeout: 30_000 });
        await composer.click();
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
    }

    await send('Ask me with ask_user whether I prefer red or blue, offering exactly those two options. After I answer, reply with the word CONFIRMED and the colour I chose, nothing else.');
    const blue = panel.getByRole('button', { name: /^blue$/i }).or(panel.getByRole('radio', { name: /^blue$/i })).or(panel.getByText(/^blue$/i)).first();
    const asked = await blue.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('the assistant asks a multiple-choice question in the panel', asked);
    if (asked) {
        await blue.click();
        const sendAnswer = panel.getByRole('button', { name: /^(send|submit)$/i });
        if (await sendAnswer.count()) await sendAnswer.first().click().catch(() => undefined);
        const continued = await panel.getByText(/CONFIRMED\s+blue/i).first().waitFor({ timeout: WAIT }).then(() => true, () => false);
        await check('after the answer, the run continues with it', continued);
    }

    // A target that differs from the current rate, so an earlier run's change can't pass for this one.
    const target = (await newYork()) === 7.5 ? 8.25 : 7.5;
    await send(`Set the sales tax rate for New York State to ${target}%.`);
    const step = await panel.getByText(/Setting store tax rate|Looking up store tax|Reading the guide|Working on it/).first().waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('steps show in the panel while the run works', step);
    // The command's approval card (kaboo-react's script card): Run it, Always run scripts like this in this chat, Don't run.
    const approve = panel.getByRole('button', { name: /^Run it$/ }).first();
    const waiting = await approve.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('the change waits for approval in the panel', waiting && (await newYork()) !== target);
    if (waiting) {
        await approve.click();
        let rate = await newYork();
        for (const started = Date.now(); rate !== target && Date.now() - started < WAIT; rate = await newYork()) await page.waitForTimeout(2000);
        await check('after approving, the run continues and the change is made', rate === target, String(rate));
    }

    const stamp = Date.now();
    const photoSvg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024"><rect width="100%" height="100%" fill="#f4f4f2"/>' +
        '<rect x="230" y="256" width="308" height="512" rx="24" fill="#1d4ed8"/></svg>';
    const photoAsset = await uploadAsset(`panel-picture-${stamp}.jpg`, await sharp(Buffer.from(photoSvg)).jpeg({ quality: 90 }).toBuffer());
    pictureProduct = (
        await asOwner('mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }', {
            input: { featuredAssetId: photoAsset, assetIds: [photoAsset], translations: [{ languageCode: 'en', name: `Panel picture ${stamp}`, slug: `panel-picture-${stamp}`, description: '' }] },
        })
    ).data?.createProduct?.id;
    const featuredId = async () => (await asOwner(`{ product(id: "${pictureProduct}") { featuredAsset { id } } }`)).data?.product?.featuredAsset?.id;
    await send(`Remove the background of the main picture of the product "Panel picture ${stamp}" (id ${pictureProduct}), then make the cut-out its main picture.`);
    // The assistant edits the picture with a command in its computer; adding the cut-out to the product is a change,
    // so each command that changes the store waits on its approval card (it may take more than one).
    const pictureRun = panel.getByRole('button', { name: /^Run it$/ }).first();
    const pictureAsked = await pictureRun.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('making the cut-out the main picture waits on an approval card', pictureAsked && (await featuredId()) === photoAsset);
    if (pictureAsked) {
        let featured = photoAsset;
        for (const started = Date.now(); featured === photoAsset && Date.now() - started < WAIT; featured = await featuredId()) {
            if (await pictureRun.isVisible().catch(() => false)) await pictureRun.click().catch(() => undefined);
            await page.waitForTimeout(2000);
        }
        await check("once its changes are approved, the cut-out is the product's main picture", !!featured && featured !== photoAsset, String(featured));
    }
    await idle();

    await send('List every product with each of its variants and their stock, one line per variant, then end with the words END OF LIST.');
    await panel.getByText(/Looking up product/).first().waitFor({ timeout: WAIT }).catch(() => undefined);
    await page.reload();
    await openPanel();
    let replayed = false;
    for (const started = Date.now(); !replayed && Date.now() - started < WAIT; replayed = (await panel.getByText(/END OF LIST/).count()) >= 2) await page.waitForTimeout(2000);
    await check('a run keeps going when the page reloads, and the panel replays it to the end', replayed);

    await send('Look up every product with its variants, then write a two-sentence description of each product, then end with the words ALL DESCRIBED.');
    await running.first().waitFor({ timeout: 60_000 }).catch(() => undefined);
    await panel.getByRole('button', { name: 'Minimize the assistant' }).click();
    await page.waitForTimeout(5000);
    await openPanel();
    let carriedOn = false;
    for (const started = Date.now(); !carriedOn && Date.now() - started < WAIT; carriedOn = (await panel.getByText(/ALL DESCRIBED/).count()) >= 2) await page.waitForTimeout(2000);
    await check('a run keeps going when the panel is closed and reopened', carriedOn);

    // A run that is surely still going when Stop is pressed: a command that takes a while (its step reads "Working
    // on it" while it runs).
    const longRun = 'Run exactly this in your computer in the foreground: sleep 40 && echo waited. Then summarise every order in the store in a sentence each.';
    await send(longRun);
    for (const since = Date.now(); Date.now() - since < WAIT; ) {
        const text = await panel.innerText().catch(() => '');
        if (/Working on it/.test(text.slice(text.lastIndexOf(longRun))) && (await running.count())) break;
        await page.waitForTimeout(500);
    }
    await page.waitForTimeout(3000);
    if (await running.count()) await sendButton.first().click();
    let stopped = await panel.getByText('Stopped. Anything the assistant changed so far is kept.').first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
    if (!stopped) {
        await page.reload();
        await openPanel();
        stopped = await panel.getByText('Stopped. Anything the assistant changed so far is kept.').first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
    }
    await check('a stopped run ends with a message in the panel', stopped);

} finally {
    await asOwner('mutation { removeStoreTaxRate(regionCode: "US-NY") { homeRate } }').catch(() => undefined);
    if (pictureProduct) {
        const pictures = (await asOwner(`{ product(id: "${pictureProduct}") { assets { id } } }`).catch(() => undefined))?.data?.product?.assets ?? [];
        await asOwner(`mutation { deleteProduct(id: "${pictureProduct}") { result } }`).catch(() => undefined);
        if (pictures.length) await asOwner('mutation($ids: [ID!]!) { deleteAssets(input: { assetIds: $ids, force: true }) { result } }', { ids: pictures.map(asset => asset.id) }).catch(() => undefined);
    }
    await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll assistant panel checks passed');
process.exitCode = failures ? 1 : 0;
