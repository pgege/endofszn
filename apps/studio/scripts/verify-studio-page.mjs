#!/usr/bin/env node
import { chromium } from 'playwright-core';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const admin = process.env.ADMIN_URL ?? 'http://admin.localhost:4210';
const stamp = Date.now();
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

async function gql(query, { token, bearer, variables } = {}) {
    const res = await fetch(`${commerce}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'vendure-token': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `studio-page-${stamp}@example.com`, givenName: 'Paige', familyName: 'Owner' });
const store = (await gql(`mutation { createStore(input: { name: "Studio Page ${stamp % 10000}", locale: "en-US" }) { id code token } }`, { bearer: owner.token })).data.createStore;
const asOwner = (query, variables) => gql(query, { token: store.token, bearer: owner.token, variables });
const design = (await asOwner('mutation { createStudioDesign(name: "Main site") { id } }')).data.createStudioDesign;
check('an owner with a store and a design', !!design?.id);

const staffEmail = `studio-page-staff-${stamp}@example.com`;
await asOwner('mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: staffEmail, role: 'STAFF' } });
await signInWithTestIssuer({ api: 'admin-api', email: staffEmail, givenName: 'Stella' });

const { mintIdToken } = await import('../../../scripts/test-issuer.mjs');
const browser = await chromium.launch();

async function openStudio(email, givenName) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await context.newPage();
    await page.goto(`${admin}/dashboard/open-source-licences.json`);
    const idToken = await mintIdToken({ audience: 'merchant', email, givenName });
    const channel = await page.evaluate(
        async ({ idToken, code }) => {
            const response = await fetch('/admin-api', {
                method: 'POST',
                credentials: 'include',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ query: 'mutation($t: String!) { authenticate(input: { oidc: { idToken: $t } }) { ... on CurrentUser { channels { id code token } } } }', variables: { t: idToken } }),
            });
            const body = await response.json();
            const found = body.data?.authenticate?.channels?.find(item => item.code === code);
            if (found) {
                const settings = JSON.parse(localStorage.getItem('vendure-user-settings') || '{}');
                localStorage.setItem('vendure-user-settings', JSON.stringify({ ...settings, activeChannelId: found.id }));
                localStorage.setItem('vendure-selected-channel-token', found.token);
            }
            return found?.code ?? null;
        },
        { idToken, code: store.code },
    );
    await page.goto(`${admin}/dashboard/studio/${design.id}`);
    return { context, page, channel };
}

const previewHeading = page => page.frameLocator('iframe[title^="Preview of"]').locator('main h1').first();

try {
    const { page, channel } = await openStudio(`studio-page-${stamp}@example.com`, 'Paige');
    check('the owner opens the studio in their store', channel === store.code);
    await previewHeading(page).waitFor({ timeout: 90_000 });
    check('the preview shows the draft', (await previewHeading(page).textContent())?.trim() === 'Made in small runs');
    const assetsLinks = await page.getByRole('link', { name: 'Assets', exact: true }).evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''));
    check('Storefront has an Assets link to the store\'s assets', assetsLinks.some(href => href.endsWith('/assets')), assetsLinks.join(', '));
    const box = await page.locator('iframe[title^="Preview of"]').boundingBox();
    const viewport = page.viewportSize();
    check('the preview fills the page below the header', !!box && !!viewport && box.height > viewport.height * 0.75 && box.width > viewport.width * 0.6, box ? `${Math.round(box.width)}×${Math.round(box.height)}` : 'no frame');
    const panel = page.getByRole('region', { name: 'Assistant' }).or(page.getByRole('dialog', { name: 'Assistant' }));
    if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Assistant/ }).first().click();
    const sharing = await panel.getByText("Design: Main site").waitFor({ timeout: 30_000 }).then(() => true, () => false);
    check("the app's assistant panel opens on the studio page and shares the design", sharing);

    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await previewHeading(page).click();
    const picked = page.locator('span.font-mono', { hasText: 'app/blocks/Hero.tsx' });
    await picked.waitFor({ timeout: 10_000 });
    check('select mode shows where the clicked element comes from', /app\/blocks\/Hero\.tsx:\d+/.test((await picked.textContent()) ?? ''), await picked.textContent());
    const chip = await panel.getByText(/Hero\.tsx:\d+/).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
    check('the picked element is added to the chat as a reference', chip);
    await panel.getByRole('button', { name: 'Minimize the assistant' }).click();
    await page.getByRole('button', { name: 'Edit code' }).click();
    await page.locator('.monaco-editor .view-lines').waitFor({ timeout: 60_000 });
    check('Edit code opens the Code tab on that file', await page.getByRole('tab', { name: /Hero\.tsx/ }).isVisible());

    await page.locator('.monaco-editor .view-line', { hasText: 'export function Hero' }).first().waitFor({ timeout: 120_000 });
    await page.locator('.monaco-editor .view-lines').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
    // Escape before Enter: on a slow machine the editor may not know the line is a comment yet and offer a
    // completion for "tab", which Enter would accept instead of ending the line (commenting out the import below).
    await page.keyboard.type('// Saved from the Code tab', { delay: 40 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    const save = page.getByRole('button', { name: /^Save/ });
    check('an edit makes Save available', await save.isEnabled());
    await save.click();
    await page.getByText(/Saved as version \d+/).waitFor({ timeout: 120_000 });
    const versions = (await asOwner('query($id: String!) { studioDesignVersions(design: $id, take: 1) { number author { kind name } } }', { id: design.id })).data.studioDesignVersions;
    check('the save makes a version by the owner', versions[0]?.number === 2 && versions[0].author.kind === 'person', JSON.stringify(versions[0]));
    const file = (await asOwner('query($id: String!) { studioDesignFile(design: $id, path: "app/blocks/Hero.tsx") { text } }', { id: design.id })).data.studioDesignFile;
    check('the file in the store has the edit', file.text.startsWith('// Saved from the Code tab\n'));
    check('the preview still renders after the save', (await previewHeading(page).textContent())?.includes('Made in small runs'));
    const command = await fetch('http://localhost:3105/internal/studio/graphql', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
            'x-studio-store': store.code,
            'x-studio-principal': Buffer.from(JSON.stringify({ kind: 'platform', name: 'Page check' })).toString('base64url'),
        },
        body: JSON.stringify({
            query: 'mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { changed } }',
            variables: { design: design.id, command: "sed -i 's#// Saved from the Code tab#// Changed in the workspace#' app/blocks/Hero.tsx" },
        }),
    }).then(response => response.json());
    check('a change made in the workspace is saved', command.data?.runStudioCommand?.changed?.includes('app/blocks/Hero.tsx'), JSON.stringify(command.errors ?? ''));
    const reloaded = await page.locator('.monaco-editor .view-line', { hasText: '// Changed in the workspace' }).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    check('the open file reloads when it changes in the workspace', reloaded);

    await page.getByRole('button', { name: /^Checks:/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Checks' });
    check('the checks open in a side sheet that offers a run to owners', await sheet.getByRole('button', { name: 'Run checks' }).isVisible());
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();

    await page.getByRole('button', { name: /^Draft/ }).click();
    const listed = await page.getByText('v2', { exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    check('the versions menu lists the versions', listed);
    await page.keyboard.press('Escape');

    await page.goto(`${admin}/dashboard/studio/${design.id}?version=1`);
    const banner = page.getByText(/You're looking at version 1/);
    check('?version=N pins that version with a banner', await banner.waitFor({ timeout: 30_000 }).then(() => true, () => false));
    await page.getByRole('button', { name: 'Back to the draft' }).click();
    check('Back to the draft unpins it', await banner.waitFor({ state: 'detached', timeout: 10_000 }).then(() => !new URL(page.url()).searchParams.has('version'), () => false), page.url());

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const preview = page.frameLocator('iframe[title^="Preview of"]');
    await preview.locator('body[data-studio-edit]').waitFor({ state: 'attached', timeout: 30_000 }).catch(() => undefined);
    let editable = false;
    for (let attempt = 0; attempt < 3 && !editable; attempt++) {
        await preview.locator('main h1').first().click().catch(() => undefined);
        editable = await preview.locator('[contenteditable]').first().waitFor({ timeout: 5_000 }).then(() => true, () => false);
    }
    await page.keyboard.type('Built to last', { delay: 20 });
    await page.keyboard.press('Enter');
    const savedText = await page.getByText(/^Saved as version \d+$/).first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
    const hero = (await asOwner('query($id: String!) { studioDesignFile(design: $id, path: "app/blocks/Hero.tsx") { text } }', { id: design.id })).data.studioDesignFile.text;
    check('editing text on the preview saves it in the code as a version', savedText && hero.includes('Built to last') && !hero.includes('Made in small runs'));
    const hint = page.getByText(/comes from the store's data/).first();
    let hinted = false;
    for (let attempt = 0; attempt < 3 && !hinted; attempt++) {
        await page.waitForTimeout(1000);
        await preview.locator('header a').first().click().catch(() => undefined);
        hinted = await hint.waitFor({ timeout: 5_000 }).then(() => true, () => false);
    }
    check('data-driven text says where it comes from and offers the assistant', hinted);
    await fetch('http://localhost:3105/internal/studio/graphql', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
            'x-studio-store': store.code,
            'x-studio-principal': Buffer.from(JSON.stringify({ kind: 'platform', name: 'Page check' })).toString('base64url'),
        },
        body: JSON.stringify({
            query: 'mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { changed } }',
            variables: { design: design.id, command: "perl -0pi -e 's#(<h1)#<Picture src=\"\" alt=\"Banner\" aspect={2} className=\"w-64\" />\n      $1#' app/blocks/Hero.tsx && sed -i \"1i import { Picture } from '@endofszn/storefront-kit';\" app/blocks/Hero.tsx" },
        }),
    });
    const placeholder = preview.locator('[data-studio-src]').first();
    const assets = page.getByRole('dialog').filter({ hasText: /asset/i }).first();
    let opened = false;
    for (let attempt = 0; attempt < 3 && !opened; attempt++) {
        await placeholder.waitFor({ timeout: 60_000 }).catch(() => undefined);
        await page.waitForTimeout(1000);
        await placeholder.click().catch(() => undefined);
        opened = await assets.waitFor({ timeout: 5_000 }).then(() => true, () => false);
    }
    check("a picture written in the code opens the store's Assets", opened);
    await page.keyboard.press('Escape');

    const staff = await openStudio(staffEmail, 'Stella');
    const staffPreview = await previewHeading(staff.page).waitFor({ timeout: 60_000 }).then(() => true, () => false);
    check('staff see the preview', staffPreview, staffPreview ? '' : (await staff.page.locator('main').innerText().catch(() => '')).slice(0, 300).replace(/\s+/g, ' '));
    check('staff can ask the assistant about the design here', await staff.page.getByRole('button', { name: /^Assistant/ }).first().isVisible());
    check('staff have no Code view', (await staff.page.getByRole('button', { name: 'Code', exact: true }).count()) === 0);
    check('staff have no Edit mode', (await staff.page.getByRole('button', { name: 'Edit', exact: true }).count()) === 0);
} finally {
    await browser.close();
    await asOwner('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id }).catch(() => undefined);
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll studio page checks passed');
process.exit(failures ? 1 : 0);
