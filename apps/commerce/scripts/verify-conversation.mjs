#!/usr/bin/env node
// Conversation memory, end to end with the real assistant. Each agent keeps its own memory, saved as it works and read
// fresh every run, never rebuilt from what the chat shows:
// - what a command printed is remembered a turn later, word for word;
// - a picture the assistant looked at is remembered a turn later;
// - a message sent while an approval waits skips it in the same run (the card closes, nothing changes) and is answered;
// - Stop in the middle of a command stops it (it never finishes), nothing starts by itself afterwards, and the next
//   message carries on knowing the command was stopped;
// - after a reload the chat goes on with everything it remembered.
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
const WAIT = 240_000;
const token = `PELICAN-${1000 + Math.floor(Math.random() * 9000)}`;
const word = `OTTER ${1000 + Math.floor(Math.random() * 9000)}`;
const marker = `/tmp/verify-conversation-${Date.now()}`;
let failures = 0;
let panelText = async () => '';

async function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 240).replace(/\n+/g, ' | ')})` : ''}`);
    if (ok) return;
    failures++;
    console.log(`      the panel ends with: ${(await panelText()).slice(-800).replace(/\n+/g, ' | ')}`);
}

const folder = await mkdtemp(path.join(tmpdir(), 'conversation-'));
const picture = path.join(folder, 'otter-card.png');
await writeFile(
    picture,
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#a7f3d0"/><text x="40" y="150" font-size="96" font-family="Arial, sans-serif" font-weight="bold" fill="#111">${word}</text></svg>`))
        .png()
        .toBuffer(),
);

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
    const sendButton = panel.locator('[data-testid="copilot-send-button"]');
    const running = sendButton.locator('svg.lucide-square');
    const idle = async () => {
        for (const started = Date.now(); Date.now() - started < WAIT && (await running.count()) > 0; ) await page.waitForTimeout(1000);
    };
    const openPanel = async () => {
        await page.goto(`${admin}/dashboard/`);
        await page.getByRole('button', { name: /^Assistant/ }).first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(1500);
        if (!(await panel.isVisible())) await page.getByRole('button', { name: /^Assistant/ }).first().click();
        await panel.waitFor({ timeout: 30_000 });
    };
    const send = async text => {
        const input = panel.getByRole('textbox').last();
        await input.fill(text);
        await input.press('Enter');
    };
    // The assistant's reply to a message: the text after the last copy of it, up to the footer.
    const replyTo = async text => {
        const all = await panelText();
        const at = all.lastIndexOf(text);
        if (at < 0) return '';
        const after = all.slice(at + text.length);
        const footer = after.indexOf('The assistant can make mistakes');
        return footer < 0 ? after : after.slice(0, footer);
    };
    const ask = async (text, pattern) => {
        await send(text);
        const deadline = Date.now() + WAIT;
        while (Date.now() < deadline) {
            const reply = await replyTo(text);
            if (pattern.test(reply) && (await running.count()) === 0) return reply;
            await page.waitForTimeout(1000);
        }
        return replyTo(text);
    };

    await openPanel();
    await panel.getByRole('button', { name: 'New conversation' }).click();

    // What a command printed is in memory, not only in what the chat shows.
    const printed = token.split('').reverse().join('');
    await ask(`Run exactly this in your computer: echo ${token} | rev. Then reply with just the word done.`, /done/i);
    const recalled = await ask('What exactly did that command print? Reply with just its output, without running anything.', new RegExp(printed));
    await check('what a command printed is remembered a turn later', recalled.includes(printed), recalled);

    // A picture the assistant looked at is remembered.
    await panel.locator('input[type=file]').first().setInputFiles(picture);
    await panel.getByText('otter-card.png').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await ask('Look at the attached picture, then reply with just the word seen.', /seen/i);
    const described = await ask('What was written on that picture? Reply with just the text, without opening it again.', new RegExp(word));
    await check('a picture it looked at is remembered a turn later', new RegExp(word).test(described), described);

    // A message while an approval waits: the same run skips the approval and answers the message.
    await send('Set the sales tax rate for New York State to 9.75%.');
    const approve = panel.getByRole('button', { name: /^Run it$/ }).first();
    const waiting = await approve.waitFor({ timeout: WAIT }).then(() => true, () => false);
    await check('a change waits for approval', waiting);
    if (waiting) {
        const instead = "Actually, don't change anything. What's 12 times 12? Reply with just the number.";
        const answered = await ask(instead, /144/);
        await check('a message sent while the approval waits is answered in the same run', /144/.test(answered), answered);
        await check("the approval it skipped can't be run any more", (await panel.getByRole('button', { name: /^Run it$/ }).count()) === 0);
    }

    // Stop in the middle of a command.
    const stopCommand = `Run exactly this in your computer in the foreground, not as a background task: sleep 45 && touch ${marker} && echo finished. Then tell me what it printed.`;
    await send(stopCommand);
    // While a command runs, its step reads "Working on it" under the message (the Details link comes with its end).
    let started = false;
    for (const since = Date.now(); !started && Date.now() - since < WAIT; ) {
        started = /Working on it/.test(await replyTo(stopCommand)) && (await running.count()) > 0;
        if (!started) await page.waitForTimeout(500);
    }
    await page.waitForTimeout(5000);
    if (started && (await running.count())) await sendButton.first().click();
    let stopped = false;
    for (const since = Date.now(); !stopped && Date.now() - since < 30_000; ) {
        stopped = /Stopped\./.test(await replyTo(stopCommand));
        if (!stopped) await page.waitForTimeout(500);
    }
    await check('Stop ends the run', started && stopped);
    await page.waitForTimeout(50_000);
    const after = await panelText();
    await check('nothing starts by itself after Stop', !/finished$/m.test(after.slice(after.lastIndexOf('Stopped'))) && (await running.count()) === 0);
    const wasRun = await ask(`Without running anything else: did the command that made ${marker} finish? Then check with ls ${marker} and tell me yes or no.`, /\b(no|yes)\b/i);
    await check('the stopped command never finished, and the assistant knows it was stopped', /\bno\b/i.test(wasRun) && !/\byes\b/i.test(wasRun.split('\n').slice(-3).join(' ')), wasRun);

    // After a reload the chat carries on from its memory.
    await idle();
    await openPanel();
    const resumed = await ask('After all that, what did the first command print? Just the output.', new RegExp(printed));
    await check('after a reload, the chat remembers what it did', resumed.includes(printed), resumed);
} finally {
    await browser.close();
}
console.log(failures ? `${failures} checks failed` : 'All conversation checks passed');
process.exitCode = failures ? 1 : 0;
