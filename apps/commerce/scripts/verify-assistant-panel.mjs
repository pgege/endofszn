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
let designId;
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
    const step = await panel.getByText(/Setting store tax rate|Looking up store tax|Reading a recipe/).first().waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('steps show in the panel while the run works', step);
    const approve = panel.getByRole('button', { name: /^Approve$/ }).first();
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
    const edited = panel.locator('img[alt="The edited picture"]').first();
    const showed = await edited.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('the picture step shows the edited picture', showed && (await edited.evaluate(image => image.complete && image.naturalWidth > 0).catch(() => false)));
    const pictureCard = panel.locator('img[alt="The picture to add"]').first();
    const pictureAsked = await pictureCard.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('making it the main picture waits on an approval card that shows the picture', pictureAsked && (await featuredId()) === photoAsset);
    if (pictureAsked) {
        await panel.getByRole('button', { name: /^Approve$/ }).first().click();
        let featured = await featuredId();
        for (const started = Date.now(); featured === photoAsset && Date.now() - started < WAIT; featured = await featuredId()) await page.waitForTimeout(2000);
        await check("after that one approval, the cut-out is the product's main picture", !!featured && featured !== photoAsset, String(featured));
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

    await send('Look up every order in the store and summarise each one in a sentence.');
    await panel.getByText(/Looking up orders/).first().waitFor({ timeout: WAIT }).catch(() => undefined);
    if (await running.count()) await sendButton.first().click();
    let stopped = await panel.getByText('Stopped. Anything the assistant changed so far is kept.').first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
    if (!stopped) {
        await page.reload();
        await openPanel();
        stopped = await panel.getByText('Stopped. Anything the assistant changed so far is kept.').first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
    }
    await check('a stopped run ends with a message in the panel', stopped);

    const design = (await asOwner('mutation { createStudioDesign(name: "Panel check") { id } }')).data?.createStudioDesign;
    designId = design?.id;
    await page.goto(`${admin}/dashboard/studio/${designId}`);
    await panel.getByText('Design: Panel check').waitFor({ timeout: 60_000 });
    await panel.getByRole('button', { name: 'New conversation' }).click();
    const approveOnce = panel.getByRole('button', { name: /^Approve$/ });
    const approveAll = panel.getByRole('button', { name: /^Approve all$/ });
    const answerSent = panel.getByText(/^(Answer sent|Response submitted)$/);

    await send('Take a phone screenshot of the home page with runStudioCommand (studio open / --phone --screenshot) and tell me in one sentence what it shows.');
    const shot = panel.locator('img[alt="Screenshot of the preview"]').first();
    const shown = await shot.waitFor({ timeout: WAIT }).then(() => true, () => false);
    const loaded = shown && (await shot.evaluate(image => image.complete && image.naturalWidth > 0).catch(() => false));
    await check('a read-only studio command runs without an approval card', shown && (await approveOnce.count()) === 0);
    await check('a studio command step shows its screenshot in the panel', loaded);
    await check('the step shows the command and its output', shown && (await panel.getByText('studio open / --phone --screenshot').count()) > 0 && (await panel.getByText('Output', { exact: true }).count()) > 0);

    await send(
        'Make two runStudioCommand calls at the same time, as parallel tool calls in one step: printf \'export const one = 1;\\n\' > app/one.ts and printf \'export const two = 2;\\n\' > app/two.ts. When both have run, reply with the words BOTH DONE.',
    );
    const bothDone = panel.getByText(/^BOTH DONE/);
    const together = await approveAll.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('two edits in one turn wait for approval together', together);
    if (together) await approveAll.click();
    for (let started = Date.now(); !together && Date.now() - started < WAIT && !(await bothDone.count()); ) {
        if (await approveOnce.count()) await approveOnce.first().click();
        await page.waitForTimeout(2000);
    }
    const flowed = await bothDone.last().waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('after Approve all, both edits finish live without a reload', flowed && (await answerSent.count()) === 0, flowed ? '' : 'no reply');

    await send("Run printf 'export const three = 3;\\n' > app/three.ts with runStudioCommand, then reply with the words THREE DONE.");
    const third = await approveOnce.first().waitFor({ timeout: WAIT }).then(() => true, () => false);
    if (third) {
        const [request, conversation] = psql(
            `SELECT request || '|' || conversation FROM assistant_approval WHERE status = 'pending' AND "subjectKey" = 'store:${store}/design-code/${designId}' ORDER BY "createdAt" DESC LIMIT 1`,
        ).split('|');
        const administrator = (await asOwner('{ activeAdministrator { id } }')).data?.activeAdministrator?.id;
        await fetch(`${base}/internal/approvals/${encodeURIComponent(request)}/decision`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            body: JSON.stringify({ owner: `admin:${administrator}`, conversation, decision: 'denied', reason: 'decided elsewhere' }),
        });
        await approveOnce.first().click();
    }
    const reason = panel.getByText(/Your answer wasn't recorded: This request was already decided/).first();
    const explained = third && (await reason.waitFor({ timeout: 60_000 }).then(() => true, () => false));
    const back = explained && (await approveOnce.first().waitFor({ timeout: 60_000 }).then(() => true, () => false));
    await check('a refused answer says why, and its request comes back to be answered', explained && back && (await answerSent.count()) === 0);
    if (back) {
        await panel.getByRole('button', { name: /^Deny$/ }).first().click();
        await panel.getByRole('button', { name: /^Deny$/ }).first().click();
    }
    const settled = back && (await reason.waitFor({ state: 'detached', timeout: WAIT }).then(() => true, () => false));
    await idle();
    await check('answering it again goes through', settled && (await approveOnce.count()) === 0 && (await answerSent.count()) === 0);

    await send("Ask the UI expert to review the home page of this design's draft, focusing on the hero, then tell me which findings you confirmed.");
    const review = panel.locator('.kaboo-agent-card', { hasText: 'Reviewing the storefront' }).first();
    const reviewing = await review.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check("a review shows the UI expert's work as a card in the chat", reviewing);
    const reviewed = reviewing && (await review.locator('.kaboo-status-done').waitFor({ timeout: WAIT }).then(() => true, () => false));
    await idle();
    if (reviewed) {
        await review.locator('.kaboo-drill-btn').click();
        const drill = page.locator('.kaboo-drill-detail:not(.kaboo-hidden)');
        const opened = await drill.waitFor({ timeout: 10_000 }).then(() => true, () => false);
        await check("View details opens the UI expert's steps", opened && /Reading a rule|Looking up store data/.test(await drill.innerText()));
        await page.locator('.kaboo-breadcrumb-link').first().click();
        await check('the breadcrumb goes back to the chat', await drill.waitFor({ state: 'detached', timeout: 10_000 }).then(() => true, () => false));
        const checkedAfter = await review.evaluate(card => {
            const steps = [...card.ownerDocument.querySelectorAll('*')].filter(node => /^(Looked at the code|Studio: (screenshot|open|check|inspect))$/.test(node.textContent?.trim() ?? ''));
            return steps.some(step => card.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING);
        });
        await check('the assistant checks the findings itself before it reports them', checkedAfter);
    }

    await send('Make one variation named quiet with variation_builder: on its copy, change only the big hero heading to say "Quiet hours". Then tell me what it looks like.');
    const builder = panel.locator('.kaboo-agent-card', { hasText: 'Building a variation' }).first();
    let answeredInCard = false;
    for (let started = Date.now(), clicks = 0; Date.now() - started < WAIT * 2 && clicks < 12; ) {
        if (await approveOnce.count()) {
            if ((await builder.count()) && (await builder.locator('.kaboo-status-interrupted').count())) answeredInCard = true;
            await approveOnce.first().click();
            clicks++;
        } else if ((await running.count()) === 0 && (await builder.locator('.kaboo-status-done').count())) {
            break;
        }
        await page.waitForTimeout(2000);
    }
    await check("a variation shows its builder's work as a card", (await builder.count()) > 0);
    await check('an approval the builder waits on shows with its card and can be answered', answeredInCard);
    await check("the builder's card finishes", (await builder.locator('.kaboo-status-done').count()) > 0);
    await check('a question shows once', (await panel.getByRole('button', { name: /^Submit$/ }).count()) <= 1);

    const cardTitles = panel.getByText(/^Panel check · version \d+$/);
    const newestCard = async () => Math.max(0, ...(await cardTitles.allTextContents()).map(title => Number(title.match(/version (\d+)/)?.[1] ?? 0)));
    const before = await newestCard();
    await send('Change the big heading in app/blocks/Hero.tsx to say "Built to last". Nothing else.');
    const allow = panel.getByRole('button', { name: /^Allow for this chat$/ }).first();
    if (await allow.waitFor({ timeout: WAIT }).then(() => true, () => false)) await allow.click();
    let number = before;
    for (const started = Date.now(); number <= before && Date.now() - started < WAIT; number = await newestCard()) await page.waitForTimeout(1000);
    const carded = number > before;
    await check("the turn ends with a card for the design's new version", carded);
    if (carded) {
        const card = () => panel.locator('div.rounded-lg.border', { hasText: `Panel check · version ${number}` }).last();
        await page.reload();
        await openPanel();
        await check('the card is still there after a reload', await card().waitFor({ timeout: 60_000 }).then(() => true, () => false));
        await card().getByRole('button', { name: 'Preview', exact: true }).click();
        const pinned = await page.getByText(new RegExp(`You're looking at version ${number}`)).waitFor({ timeout: 30_000 }).then(() => true, () => false);
        await check('Preview opens the studio pinned to that version', pinned && new URL(page.url()).searchParams.get('version') === String(number), page.url());
        await card().getByRole('button', { name: 'Restore', exact: true }).click();
        const answered = await page.getByText(/^Restored as version \d+$|already matches version/).first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
        await check('Restore answers: restored, or already the draft', answered, answered ? '' : (await page.locator('[data-sonner-toast]').allTextContents()).join(' | '));
    }
} finally {
    await asOwner('mutation { removeStoreTaxRate(regionCode: "US-NY") { homeRate } }').catch(() => undefined);
    if (designId) await asOwner('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: designId }).catch(() => undefined);
    if (pictureProduct) {
        const pictures = (await asOwner(`{ product(id: "${pictureProduct}") { assets { id } } }`).catch(() => undefined))?.data?.product?.assets ?? [];
        await asOwner(`mutation { deleteProduct(id: "${pictureProduct}") { result } }`).catch(() => undefined);
        if (pictures.length) await asOwner('mutation($ids: [ID!]!) { deleteAssets(input: { assetIds: $ids, force: true }) { result } }', { ids: pictures.map(asset => asset.id) }).catch(() => undefined);
    }
    await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll assistant panel checks passed');
process.exitCode = failures ? 1 : 0;
