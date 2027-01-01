#!/usr/bin/env node
// The design page in the browser: the details minimise, close and come back (remembered across a reload), the checks
// run from the page on a draft and on a version (showing "Checking…" while they run), Publish uses the version's
// result, icons are named on hover, and editing with the assistant is a labelled button. Needs the local stack and the dashboard on ADMIN_URL. With SHOTS=<folder>, it
// saves a picture of each state there.
import { chromium } from 'playwright-core';
import { mintIdToken, signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const admin = process.env.ADMIN_URL ?? 'http://admin.localhost:4210';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const shots = process.env.SHOTS ?? '';
const store = 'northside';
const email = `admin@${store}.test`;
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 200).replace(/\n+/g, ' | ')})` : ''}`);
    if (!ok) failures++;
}
const passes = promise => promise.then(() => true, () => false);

// A design with a version and a draft that has one save (so its checks have run), through the Admin API.
const owner = await signInWithTestIssuer({ api: 'admin-api', email });
const storefront = await fetch(`${commerce}/api/commerce/storefront?store=${store}`).then(response => response.json());
const gql = async (query, variables = {}) =>
    (await fetch(`${commerce}/admin-api`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}`, 'vendure-token': storefront.token }, body: JSON.stringify({ query, variables }) })).json();
const created = await gql('mutation($name: String!) { createArtifact(name: $name) { id } }', { name: `Page check ${new Date().toISOString().slice(11, 19)}` });
const design = created.data?.createArtifact?.id;
if (!design) throw new Error(`Couldn't create a design: ${JSON.stringify(created.errors)}`);
const saved = await gql('mutation($id: String!) { saveArtifactFiles(artifactId: $id, message: "Notes", files: [{ path: "DESIGN.md", content: "# Notes\\n\\nA page check.\\n" }]) { number } }', { id: design });
const draft = saved.data?.saveArtifactFiles?.number;
if (!draft) throw new Error(`Couldn't save to a draft: ${JSON.stringify(saved.errors)}`);

const browser = await chromium.launch();
try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const picture = async name => shots && (await page.screenshot({ path: `${shots}/${name}.png` }));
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
            for (const key of Object.keys(localStorage)) if (key.startsWith('endofszn.designs.details.')) localStorage.removeItem(key);
        },
        { idToken, code: store },
    );

    const checksButton = page.getByRole('button', { name: /Checks passed|check(s)? failed|Checking…|Not checked|Checks didn't run/ });
    const sheet = page.getByRole('region', { name: 'Details' }).or(page.getByRole('complementary', { name: 'Details' }));

    // Floating controls, on the draft.
    await page.goto(`${admin}/dashboard/designs/${design}?at=cr/${draft}`);
    await checksButton.first().waitFor({ timeout: 60_000 });
    check('floating: the details start minimised, the capsule saying how the checks went', (await sheet.count()) === 0 && (await checksButton.count()) === 1, await checksButton.first().innerText());
    await picture('floating-draft-minimised');
    await checksButton.first().click();
    check('floating: the Checks button opens the checks', await passes(sheet.getByRole('tab', { name: /Checks/, selected: true }).waitFor({ timeout: 5000 })));
    await picture('floating-draft-checks');
    await sheet.getByRole('tab', { name: 'Draft' }).click();
    check('floating: the Draft tab has the merge and the files', await passes(sheet.getByRole('button', { name: 'Merge into a new version' }).waitFor({ timeout: 5000 })));
    await picture('floating-draft-about');
    await sheet.getByRole('button', { name: /Minimise/ }).click();
    check('floating: minimise folds it back into the capsule', (await sheet.count()) === 0 && (await checksButton.count()) === 1);
    check('floating: with the details tucked away, Merge is up top', await passes(page.getByRole('button', { name: 'Merge', exact: true }).waitFor({ timeout: 5000 })));
    await checksButton.first().click();
    await sheet.getByRole('button', { name: 'Close' }).click();
    check('floating: close hides the capsule too; the Checks button comes back up top', (await sheet.count()) === 0 && (await checksButton.count()) === 1);
    await picture('floating-draft-closed');
    await page.reload();
    await checksButton.first().waitFor({ timeout: 60_000 });
    check('floating: a reload opens it the way it was left (closed)', (await sheet.count()) === 0);
    await page.keyboard.press(']');
    check('floating: ] opens the details again', await passes(sheet.first().waitFor({ timeout: 5000 })));

    // Running a draft's checks from the page.
    await sheet.getByRole('tab', { name: /Checks/ }).click();
    await sheet.getByRole('button', { name: /Check again|Run checks/ }).click();
    const checking = page.getByRole('button', { name: 'Checking…' });
    check("a draft's checks run from the page and show as checking", await passes(checking.first().waitFor({ timeout: 10_000 })));
    await picture('floating-draft-checking');
    check('they finish by themselves', await passes(checking.first().waitFor({ state: 'detached', timeout: 240_000 })), await checksButton.first().innerText());

    // A version's checks before going live, run from the page; Publish uses their result.
    await page.goto(`${admin}/dashboard/designs/${design}?at=v1`);
    await checksButton.first().waitFor({ timeout: 60_000 });
    await sheet.getByRole('tab', { name: /Checks/ }).click();
    await sheet.getByRole('button', { name: /Run checks|Check again/ }).click();
    check("a version's checks before going live run from the page", await passes(checking.first().waitFor({ timeout: 10_000 })));
    check('and finish with a result', await passes(checking.first().waitFor({ state: 'detached', timeout: 240_000 })), await checksButton.first().innerText());
    await picture('floating-version-checks');
    await page.getByRole('button', { name: /^(Publish|Live)$/ }).first().click();
    const dialog = page.getByRole('dialog');
    const reused = await passes(dialog.getByText(/Checks passed|Checks failed|Checks didn't run/).first().waitFor({ timeout: 8000 }));
    check('Publish shows the result at once, without checking again', reused);
    await page.keyboard.press('Escape');

    // Icons are named on hover, and editing with the assistant is a labelled button that says who does the work.
    const hover = async (name, text) => {
        await page.getByRole('button', { name, exact: true }).first().hover();
        const shown = await passes(page.getByText(text).first().waitFor({ timeout: 3000 }));
        await page.mouse.move(0, 0);
        return shown;
    };
    check('hovering the view icons names them', (await hover('Code', "Code: read and edit the design's files yourself")) && (await hover('Compare', 'Compare two versions or drafts side by side')));
    check('hovering the screen icons names them', (await hover('Phone', 'See it on a phone (390 wide)')) && (await hover('Tablet', 'See it on a tablet (834 wide)')));
    check('hovering back names it', await hover('Back to all designs', 'Back to all designs'));
    const edit = page.getByRole('button', { name: 'Edit with assistant' });
    check('editing with the assistant is a labelled button', (await edit.innerText().catch(() => '')).trim() === 'Edit with assistant', await edit.innerText().catch(() => ''));
    await edit.hover();
    check('its hover says the assistant makes the change in a draft', await passes(page.getByText(/the assistant edits the design in a draft/).first().waitFor({ timeout: 3000 })));
    await picture('hover-edit');
} finally {
    await browser.close();
}

console.log(failures ? `${failures} checks failed` : 'All design page checks passed');
process.exitCode = failures ? 1 : 0;
