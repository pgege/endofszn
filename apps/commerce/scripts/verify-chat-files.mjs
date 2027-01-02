#!/usr/bin/env node
// Chat files, end to end with the real assistant. No file goes to the model: the files a message comes with are listed
// on its turn, earlier ones are in ~/files/index.md, and the assistant opens them in its computer. A picture attached in
// the panel is opened and read that turn; so is a document with an awkward name (dots, spaces, brackets); a later turn
// with nothing attached finds the earlier files, when they came and with which message; the index lists them; and
// after a reload the resumed chat still has them.
// Needs the local stack (commerce, api, workspace, the merchant agent) and the dashboard on ADMIN_URL.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { mintIdToken, signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const admin = process.env.ADMIN_URL ?? 'http://admin.localhost:4210';
const store = 'northside';
const email = `admin@${store}.test`;
const word = `ZEBRA ${1000 + Math.floor(Math.random() * 9000)}`;
const fileName = 'zebra-card.png';
const sku = `KIWI-${1000 + Math.floor(Math.random() * 9000)}`;
const price = `${10 + Math.floor(Math.random() * 80)}.50`;
const documentName = 'price list (2027).csv';
let failures = 0;
let panelText = async () => '';

async function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 240).replace(/\n+/g, ' | ')})` : ''}`);
    if (ok) return;
    failures++;
    console.log(`      the panel ends with: ${(await panelText()).slice(-800).replace(/\n+/g, ' | ')}`);
}

// A picture only the model can read the word on.
const folder = await mkdtemp(path.join(tmpdir(), 'chat-files-'));
const picture = path.join(folder, fileName);
await writeFile(
    picture,
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#fde047"/><text x="40" y="150" font-size="96" font-family="Arial, sans-serif" font-weight="bold" fill="#111">${word}</text></svg>`))
        .png()
        .toBuffer(),
);
const priceList = path.join(folder, documentName);
await writeFile(priceList, `sku,name,price\nNS-CARGO-30-BLK,Cargo trousers,89.00\n${sku},Kiwi tote,${price}\n`);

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

    const panel = page.getByRole('region', { name: 'Assistant' }).or(page.getByRole('dialog', { name: 'Assistant' }));
    panelText = () => panel.innerText().catch(() => '');
    const openPanel = async () => {
        await page.goto(`${admin}/dashboard/`);
        await page.getByRole('button', { name: /^Assistant/ }).first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(1500);
        if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Assistant/ }).first().click();
        await panel.waitFor({ timeout: 30_000 });
    };
    // Sends a message and waits for the assistant's reply to it: the text after the last copy of the message (a reloaded
    // panel re-renders its history, so positions from before sending don't hold).
    const ask = async (text, pattern) => {
        const input = panel.getByRole('textbox').last();
        await input.fill(text);
        await input.press('Enter');
        // Only the conversation: the footer and the screen reader's "The assistant replied: …" (which can still hold the
        // previous answer) come after it.
        const replyTo = async () => {
            const all = await panelText();
            const at = all.lastIndexOf(text);
            if (at < 0) return '';
            const after = all.slice(at + text.length);
            const footer = after.indexOf('The assistant can make mistakes');
            return footer < 0 ? after : after.slice(0, footer);
        };
        const deadline = Date.now() + 240_000;
        while (Date.now() < deadline) {
            const reply = await replyTo();
            if (pattern.test(reply)) return reply;
            await page.waitForTimeout(1000);
        }
        return replyTo();
    };

    await openPanel();
    await panel.getByRole('button', { name: 'New conversation' }).click();
    await panel.locator('input[type=file]').first().setInputFiles(picture);
    await panel.getByText(fileName).first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    const seen = await ask('What is written on the attached picture? Reply with just the text on it.', new RegExp(word));
    await check('the attached picture is opened and read on its turn', new RegExp(word).test(seen), seen);

    await panel.locator('input[type=file]').first().setInputFiles(priceList);
    await panel.getByText(documentName).first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    const priced = await ask(`What price does the attached price list give ${sku}? Reply with just the number.`, new RegExp(price.replace('.', '\\.')));
    await check('a document whose name Bedrock refuses inline is opened and read on its turn', new RegExp(price.replace('.', '\\.')).test(priced), priced);

    // Nothing is attached to this message: the assistant has to find the earlier files in ~/files/index.md.
    const listed = await ask(
        'Which files have I sent in this chat, and for each, when did it arrive and with which of my messages? One line per file.',
        new RegExp(`${fileName.replace('.', '\\.')}[\\s\\S]*What is written`, 'i'),
    );
    await check('a later turn finds the earlier files, when they came and with which message', new RegExp(fileName.replace('.', '\\.')).test(listed) && /What is written/i.test(listed), listed);

    const indexed = await ask(`Run cat ~/files/index.md in your computer and quote the line about ${fileName} exactly.`, /by the person/);
    await check("the computer's ~/files/index.md lists it, put there by the person", new RegExp(`${fileName.replace('.', '\\.')}[\\s\\S]*by the person`).test(indexed), indexed);

    await openPanel();
    const resumed = await ask('Which files does this chat have? Just their names.', new RegExp(fileName.replace('.', '\\.')));
    await check('after a reload, the resumed chat still has the file', new RegExp(fileName.replace('.', '\\.')).test(resumed), resumed);
} finally {
    await browser.close();
}
console.log(failures ? `${failures} checks failed` : 'All chat file checks passed');
process.exitCode = failures ? 1 : 0;
