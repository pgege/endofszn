#!/usr/bin/env node
// The agents' computers end to end, as the merchant agent uses them: sandbox_run over MCP with a real assistant
// session, eos against the local commerce, skills, command tokens, whole-run approval, and pictures.
// Needs the local stack (commerce, skills, workspace) and Docker with endofszn/workspace-computer:local built.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const workspace = process.env.WORKSPACE_URL ?? 'http://localhost:3106';
const key = process.env.COMMERCE_INTERNAL_KEY ?? '';
let failures = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 160).replace(/\n/g, ' | ')})` : ''}`);
  if (!ok) failures++;
}

const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const conversation = `verify-workspace-${randomUUID()}`;
const exchanged = await fetch(`${commerce}/internal/assistant-sessions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-internal-key': key },
  body: JSON.stringify({ session: owner.token, actor: 'merchant-assistant', conversation, store: 'northside' }),
});
const session = (await exchanged.json()).token;
check('an assistant session for a fresh chat', typeof session === 'string', exchanged.status);

const client = new Client({ name: 'verify-workspace', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${workspace}/api/agent/workspace/mcp`)));
const tools = await client.listTools();
check('the workspace MCP has one tool, sandbox_run', tools.tools.map(tool => tool.name).join() === 'sandbox_run');

const runId = randomUUID();
async function run(command, toolCallId = randomUUID()) {
  const result = await client.callTool({ name: 'sandbox_run', arguments: { command }, _meta: { 'endofszn/assistantSession': session, 'endofszn/runId': runId, toolCallId } });
  const text = result.content.filter(item => item.type === 'text').map(item => item.text).join('\n');
  return { result, text, toolCallId, images: result.content.filter(item => item.type === 'image') };
}

const listed = await run('eos products list --take 3 --fields "id name"');
check('eos reads the store as the person', /^id\s+name/m.test(listed.text), listed.text);
check('each step says what it did in the person\'s words', listed.result.structuredContent?.kaboo_step?.label === 'Looking up products', JSON.stringify(listed.result.structuredContent?.kaboo_step));
const rawQuery = await run(`eos api query '{ activeChannel { code } }'`);
check('raw GraphQL is refused, with the way to find the command', /eos api isn't available; use the command for this/.test(rawQuery.text) && /eos search/.test(rawQuery.text), rawQuery.text.slice(0, 200));
const productId = (await run('eos products list --take 1 -q')).text.trim().split('\n')[0];
check('-q prints ids for pipes', /^\d+$/.test(productId), productId);

const skill = await run('head -5 /skills/change-prices-and-stock/SKILL.md');
check('the merchant skills are in /skills', /name: change-prices-and-stock/.test(skill.text), skill.text);
const read = await run('cat /skills/run-a-sale/SKILL.md > /dev/null && echo read');
check('reading a skill is labelled with its title', read.result.structuredContent?.kaboo_step?.label === 'Reading the guide: Run a sale or coupon code', JSON.stringify(read.result.structuredContent?.kaboo_step));
const recorded = execFileSync('psql', [process.env.COMMERCE_DATABASE_URL, '-qAtc', `SELECT skill FROM assistant_skill_use WHERE "runId" = '${runId}'`], { encoding: 'utf8' }).trim();
check('reading a skill in the computer is recorded against the run', /read/.test(read.text) && recorded.split('\n').includes('run-a-sale'), recorded || 'nothing recorded');

const kept = await run('echo kept > ~/work/note.txt && cat ~/work/note.txt');
const again = await run('cat ~/work/note.txt');
check('one computer per chat, kept between commands', kept.text.trim() === 'kept' && again.text.trim() === 'kept', again.text);

const tokenRun = await run('printf %s "$KABOO_WORKSPACE_TOKEN"');
const token = tokenRun.text.trim();
const afterwards = await fetch(`${commerce}/admin-api`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ query: '{ me { id } }' }) });
check("a command's token stops working when its command ends", token.startsWith('kwt_') && afterwards.status === 401, afterwards.status);

const sneak = await run(
  `curl -s -X POST -H "Authorization: Bearer $KABOO_WORKSPACE_TOKEN" -H "content-type: application/json" -d '{"query":"mutation { updateProduct(input: { id: \\"${productId}\\", enabled: true }) { id } }"}' "$KABOO_WORKSPACE_API"`,
);
check("a change hidden in a command that wasn't approved is refused", /NOT_APPROVED/.test(sneak.text), sneak.text);

const change = `eos products update --input '{"id":"${productId}","enabled":true}' --fields "id enabled"`;
const asked = await run(change);
const reply = asked.result.structuredContent?.kaboo_approval;
check('a command that changes the store asks first, for the whole run', reply?.kind === 'script-run' && reply.card?.changes?.[0]?.command === 'products update', asked.text);
const elsewhere = await fetch(`${workspace}/internal/workspace/approvals/${reply?.request}/decision`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-internal-key': key },
  body: JSON.stringify({ conversation: 'someone-elses-chat', decision: 'approved' }),
});
check("a decision from another conversation is refused", elsewhere.status === 403, elsewhere.status);
const decided = await fetch(`${workspace}/internal/workspace/approvals/${reply?.request}/decision`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-internal-key': key },
  body: JSON.stringify({ conversation, decision: 'approved', scope: 'once' }),
});
check('the decision is recorded', decided.ok, decided.status);
const ran = await run(change, asked.toolCallId);
check('called again after approval, it runs', /enabled:\s+true/.test(ran.text), ran.text);

const picture = await run('convert -size 16x16 xc:red ~/work/red.png && view ~/work/red.png');
check('view attaches a picture to the result', picture.images.length === 1 && picture.images[0].mimeType === 'image/png', picture.text);

const added = await run('eos files add --file ~/work/red.png --name "Red square.png" -q');
const fileId = added.text.trim().split('\n')[0];
check('eos files add keeps a file in the chat, without asking', /^\d+$/.test(fileId) && !added.result.structuredContent?.kaboo_approval, added.text);
const listedFiles = await run('eos files list --json');
check("eos files list shows the chat's files", listedFiles.text.includes('Red square.png'), listedFiles.text);
const pulled = await run(`eos files get --id ${fileId} -q && stat -c %a "$(eos files get --id ${fileId} -q)"`);
check('eos files get pulls a read-only copy into ~/files, named by id', new RegExp(`/home/agent/files/${fileId}-Red[^\\n]*\\.png\\n444`).test(pulled.text), pulled.text);
const promote = await run(`eos files promote --id ${fileId}`);
check('eos files promote asks the person first', promote.result.structuredContent?.kaboo_approval?.kind === 'script-run', promote.text);

const refused = await run('verb=update; eos products $verb');
check('a call not written literally is refused before running', refused.result.isError && /written literally/.test(refused.text), refused.text);

// What a design's build and commits need: the store's settings in every command's login shell, and git's author.
const setup = await run('echo "store=$ENDOFSZN_STORE api=${ENDOFSZN_SHOP_API:+set} token=${ENDOFSZN_CHANNEL_TOKEN:+set}"; git config user.name');
check("the computer has the store's build settings and git's author", /store=northside api=set token=set\n\S/.test(setup.text), setup.text);
const flagged = await run('eos products list --all -q --limit 1 | wc -l');
check('a flag before -q is true, and -q still counts', /^\s*1\s*$/m.test(flagged.text), flagged.text);

// Background work: `tasks start` returns at once; the command reports its own end, and its result is delivered to the
// chat's inbox (kaboo-runtime's, where the api starts the assistant's next turn from it) exactly once.
const inboxRows = () =>
  execFileSync('psql', [process.env.WORKSPACE_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5434/endofszn', '-qAtc', `SELECT id || ' ' || status || ' ' || (event->>'title') FROM kaboo_thread_inbox WHERE thread_id = '${conversation}' ORDER BY seq`], { encoding: 'utf8' }).trim();
const startedAt = performance.now();
const started = await run(`mkdir -p ~/work/bg && cd ~/work/bg && tasks start --label "Counting" -- sh -c 'sleep 3; pwd; echo done-in-background'`);
const number = /^task (\d+) started · Counting$/m.exec(started.text)?.[1];
check('tasks start returns at once with the task', Boolean(number) && performance.now() - startedAt < 10_000, started.text);
const runningNow = await run('tasks --running -q');
check('tasks lists it while it runs', runningNow.text.split('\n').includes(number), runningNow.text);
let delivered = '';
for (let waited = 0; waited < 30_000 && !delivered.includes(`Task ${number} finished`); waited += 500) {
  await new Promise(resolve => setTimeout(resolve, 500));
  delivered = inboxRows();
}
check("its end is delivered to the chat's inbox, once", delivered.split('\n').filter(line => line.includes(`Task ${number} finished: Counting`)).length === 1, delivered);
const output = await run(`tasks output ${number} | tail -2`);
check('tasks output pipes what it printed, from the folder it was started in', /\/home\/agent\/work\/bg\ndone-in-background$/.test(output.text), output.text);
const long = await run(`tasks start --label "Sleeping" -- sleep 120`);
const longNumber = /^task (\d+) started/m.exec(long.text)?.[1];
const stopped = await run(`tasks stop ${longNumber}`);
check('tasks stop ends a started command', stopped.text.trim() === `task ${longNumber} stopped`, stopped.text);
const hidden = await run(`tasks start -- eos products update --input '{"id":"${productId}","enabled":true}'`);
check('a change started in the background asks first, like any command', hidden.result.structuredContent?.kaboo_approval?.kind === 'script-run', hidden.text);
const gone = await run('job 1');
check('the old job command is gone', /job: command not found|not found/.test(gone.text), gone.text);

await client.close();
console.log(failures ? `${failures} checks failed` : 'All workspace checks passed');
process.exitCode = failures ? 1 : 0;
