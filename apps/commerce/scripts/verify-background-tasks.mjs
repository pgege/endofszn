#!/usr/bin/env node
// Background tasks in the assistant panel, end to end with the real assistant: it starts a command with `tasks start`
// and ends its turn; the status line shows the task; when it ends, a result row appears and the assistant carries on
// by itself (kaboo-runtime's runs started by events); the line clears; a reload keeps the row.
// Needs the local stack (commerce, api, workspace, the merchant agent) and the dashboard on ADMIN_URL.
import { chromium } from 'playwright-core';
import { mintIdToken, signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const admin = process.env.ADMIN_URL ?? 'http://admin.localhost:4210';
const store = 'northside';
const email = `admin@${store}.test`;
let failures = 0;
let panelText = async () => '';

async function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 200).replace(/\n+/g, ' | ')})` : ''}`);
    if (ok) return;
    failures++;
    console.log(`      the panel ends with: ${(await panelText()).slice(-800).replace(/\n+/g, ' | ')}`);
}

// Starts the test issuer in this process (commerce checks the dashboard's sign-in against it).
await signInWithTestIssuer({ api: 'admin-api', email });
const browser = await chromium.launch();
try {
    const page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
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
    await page.getByRole('button', { name: /^Assistant/ }).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Assistant/ }).first().click();
    await panel.waitFor({ timeout: 30_000 });
    await panel.getByRole('button', { name: 'New conversation' }).click();

    const input = panel.getByRole('textbox').last();
    await input.fill('Start this in the background with tasks start, labelled "Counting to twenty": sleep 20; echo counted-to-twenty. Tell me it is running and end your turn; when it finishes, tell me what it printed.');
    await input.press('Enter');

    const line = panel.getByRole('status').filter({ hasText: 'Counting to twenty' });
    const shown = await line.waitFor({ timeout: 180_000 }).then(() => true, () => false);
    await check('the status line shows the running task', shown, shown ? await line.innerText() : '');

    const row = panel.locator('.kaboo-event-row').filter({ hasText: /Task \d+ finished: Counting to twenty/ });
    const arrived = await row.waitFor({ timeout: 180_000 }).then(() => true, () => false);
    await check('when it ends, a result row appears in the conversation (not a bubble)', arrived, arrived ? await row.innerText() : '');
    const cleared = await line.waitFor({ state: 'detached', timeout: 30_000 }).then(() => true, () => false);
    await check('the status line clears once nothing runs', cleared);

    const followUp = panel.locator('.kaboo-event-message ~ *').filter({ hasText: /counted-to-twenty/ });
    const carriedOn = await followUp.first().waitFor({ timeout: 180_000 }).then(() => true, () => false);
    await check('the assistant carries on by itself and reports the result', carriedOn, carriedOn ? await followUp.first().innerText() : '');

    await row.getByRole('button', { name: 'Details' }).first().click();
    const details = page.getByText(/tasks output \d+/).first();
    await check('Details shows what the assistant was told', await details.waitFor({ timeout: 10_000 }).then(() => true, () => false));
    await page.keyboard.press('Escape');

    await page.reload();
    await page.getByRole('button', { name: /^Assistant/ }).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Assistant/ }).first().click();
    const kept = await panel.locator('.kaboo-event-row').filter({ hasText: /Counting to twenty/ }).waitFor({ timeout: 60_000 }).then(() => true, () => false);
    await check('after a reload the result row is still there', kept);
    const bubbles = await panel.locator('.kaboo-user-message').filter({ hasText: /from the system, not from the person/ }).count();
    await check('the results message never shows as the person\'s bubble', bubbles === 0, `${bubbles} bubbles`);
} finally {
    await browser.close();
}
console.log(failures ? `${failures} checks failed` : 'All background task checks passed');
process.exitCode = failures ? 1 : 0;
