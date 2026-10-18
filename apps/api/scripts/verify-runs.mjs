#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const api = process.env.API_URL ?? 'http://localhost:3100';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const base = `${api}/api/copilotkit-merchant/agent/merchant`;
let failures = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures++;
}

const storefront = await (await fetch(`${commerce}/api/commerce/storefront?store=northside`)).json();
const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const me = await (
    await fetch(`${commerce}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}`, 'vendure-token': storefront.token },
        body: JSON.stringify({ query: '{ activeAdministrator { id } }' }),
    })
).json();
const headers = { 'content-type': 'application/json', accept: 'text/event-stream', authorization: `Bearer ${owner.token}`, 'vendure-token': storefront.token };
const inputFor = (threadId, content) => ({
    threadId,
    runId: randomUUID(),
    state: {},
    messages: content ? [{ id: randomUUID(), role: 'user', content }] : [],
    tools: [],
    context: [],
    forwardedProps: {},
});

async function* eventsOf(response) {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, index).trim();
            buffer = buffer.slice(index + 1);
            if (line.startsWith('data:')) yield JSON.parse(line.slice(5));
        }
    }
}

async function startThenDrop(input, until) {
    const controller = new AbortController();
    const response = await fetch(`${base}/run`, { method: 'POST', headers, body: JSON.stringify(input), signal: controller.signal });
    if (!response.ok) throw new Error(`The run was refused: ${response.status} ${await response.text()}`);
    try {
        for await (const event of eventsOf(response)) {
            if (until(event)) break;
        }
    } catch (error) {
        if (error.name !== 'AbortError') throw error;
    }
    controller.abort();
}

async function follow(threadId) {
    const response = await fetch(`${base}/connect`, { method: 'POST', headers, body: JSON.stringify(inputFor(threadId)), signal: AbortSignal.timeout(300_000) });
    const events = [];
    for await (const event of eventsOf(response)) events.push(event);
    return events;
}

const texts = (events, runId) => {
    let inRun = false;
    let text = '';
    for (const event of events) {
        if (event.type === 'RUN_STARTED') inRun = event.runId === runId;
        if (inRun && event.type === 'TEXT_MESSAGE_CONTENT') text += event.delta;
    }
    return text;
};

const dropped = inputFor(`admin:${me.data.activeAdministrator.id}:runs-${Date.now()}`, 'How many products does the store have? Look it up, then answer with the number and their names on one line.');
await startThenDrop(dropped, event => event.type === 'TOOL_CALL_START');
const replay = await follow(dropped.threadId);
const finished = replay.some(event => event.type === 'RUN_FINISHED' && event.runId === dropped.runId);
check('a run keeps going after the chat drops its connection', finished, replay.filter(event => event.type === 'RUN_ERROR').map(event => event.message).join(' | '));
check('reconnecting replays the run to its answer', /\b5\b|five/i.test(texts(replay, dropped.runId)), texts(replay, dropped.runId).slice(0, 160));

const stopped = inputFor(`admin:${me.data.activeAdministrator.id}:runs-stop-${Date.now()}`, 'List every product with its variants and stock, one per line.');
await startThenDrop(stopped, event => event.type === 'TOOL_CALL_START');
await fetch(`${base}/stop/${encodeURIComponent(stopped.threadId)}`, { method: 'POST', headers, body: '{}' });
const afterStop = await follow(stopped.threadId);
check('a stopped run ends with a message saying so', /Stopped\. Anything the assistant changed so far is kept\./.test(texts(afterStop, stopped.runId)), texts(afterStop, stopped.runId).slice(-160));

console.log(failures ? `\n${failures} check(s) failed` : '\nAll run checks passed');
process.exitCode = failures ? 1 : 0;
