#!/usr/bin/env node
import { chromium } from 'playwright-core';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const admin = process.env.ADMIN_URL ?? 'http://admin.localhost:4200';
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
    check('the builder chat is there for owners', await page.getByPlaceholder(/Describe what Main site should look like/).isVisible());

    const headline = page.locator('[id="content-hero.headline"]');
    await headline.waitFor({ timeout: 30_000 });
    check('the Content tab is generated from the design', await page.getByRole('heading', { name: 'Hero', level: 3 }).isVisible());
    await headline.fill('Made close to home');
    await page.waitForFunction(() => true);
    await previewHeading(page).filter({ hasText: 'Made close to home' }).waitFor({ timeout: 10_000 });
    check('typing in the Content tab changes the preview at once', true);
    await page.getByText(/Draft revision 1/).waitFor({ timeout: 10_000 });
    const saved = (await asOwner('query($id: String!) { studioDesignContent(design: $id) { draftRevision draft } }', { id: design.id })).data.studioDesignContent;
    check('the content is saved as a draft revision', saved.draftRevision === 1 && saved.draft.hero.headline === 'Made close to home');
    await page.reload();
    await previewHeading(page).filter({ hasText: 'Made close to home' }).waitFor({ timeout: 90_000 });
    check('after a reload the preview still shows the draft content', true);

    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await previewHeading(page).click();
    const picked = page.locator('span.font-mono', { hasText: 'app/blocks/Hero.tsx' });
    await picked.waitFor({ timeout: 10_000 });
    check('select mode shows where the clicked element comes from', /app\/blocks\/Hero\.tsx:\d+/.test((await picked.textContent()) ?? ''), await picked.textContent());
    await page.getByRole('button', { name: 'Edit code' }).click();
    await page.locator('.monaco-editor .view-lines').waitFor({ timeout: 60_000 });
    check('Edit code opens the Code tab on that file', await page.getByRole('tab', { name: /Hero\.tsx/ }).isVisible());

    await page.locator('.monaco-editor .view-lines').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
    await page.keyboard.type('// Saved from the Code tab\n');
    const save = page.getByRole('button', { name: /^Save/ });
    check('an edit makes Save available', await save.isEnabled());
    await save.click();
    await page.getByText(/Saved as version \d+/).waitFor({ timeout: 120_000 });
    const versions = (await asOwner('query($id: String!) { studioDesignVersions(design: $id, take: 1) { number author { kind name } } }', { id: design.id })).data.studioDesignVersions;
    check('the save makes a version by the owner', versions[0]?.number === 2 && versions[0].author.kind === 'person', JSON.stringify(versions[0]));
    const file = (await asOwner('query($id: String!) { storeDesignFile(design: $id, path: "app/blocks/Hero.tsx") { text } }', { id: design.id })).data.storeDesignFile;
    check('the file in the store has the edit', file.text.startsWith('// Saved from the Code tab\n'));
    check('the preview still renders after the save', (await previewHeading(page).textContent())?.includes('Made close to home'));
    const command = await fetch(`http://localhost:3105/internal/studio/designs/${design.id}/command`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '', 'x-studio-store': store.code },
        body: JSON.stringify({ actor: { kind: 'platform', name: 'Page check' }, command: "sed -i 's#// Saved from the Code tab#// Changed in the workspace#' app/blocks/Hero.tsx" }),
    });
    check('a change made in the workspace is saved', command.ok, String(command.status));
    const reloaded = await page.locator('.monaco-editor .view-line', { hasText: '// Changed in the workspace' }).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    check('the open file reloads when it changes in the workspace', reloaded);

    await page.getByRole('tab', { name: 'Checks' }).click();
    check('the Checks tab offers a run to owners', await page.getByRole('button', { name: 'Run checks' }).isVisible());

    await page.getByRole('button', { name: /^Draft/ }).click();
    const listed = await page.getByText('v2', { exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    check('the versions menu lists the versions', listed);
    await page.keyboard.press('Escape');

    const staff = await openStudio(staffEmail, 'Stella');
    const staffPreview = await previewHeading(staff.page).waitFor({ timeout: 60_000 }).then(() => true, () => false);
    check('staff see the preview', staffPreview, staffPreview ? '' : (await staff.page.locator('main').innerText().catch(() => '')).slice(0, 300).replace(/\s+/g, ' '));
    check('staff have no builder chat', await staff.page.getByText("Only the store's owners use the builder").isVisible());
    check('staff have no Code tab', (await staff.page.getByRole('tab', { name: 'Code' }).count()) === 0);
    check("staff can't change content", await staff.page.locator('[id="content-hero.headline"]').isDisabled());
} finally {
    await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll studio page checks passed');
process.exit(failures ? 1 : 0);
