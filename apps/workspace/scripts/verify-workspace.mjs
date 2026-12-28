#!/usr/bin/env node
// The agents' computers end to end, as the merchant agent uses them: sandbox_run over MCP with a real assistant
// session, eos against the local commerce, skills, command tokens, whole-run approval, and pictures.
// Needs the local stack (commerce, skills, workspace) and Docker with endofszn/workspace-computer:local built.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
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
const productId = (await run('eos products list --take 1 -q')).text.trim().split('\n')[0];
check('-q prints ids for pipes', /^\d+$/.test(productId), productId);

const skill = await run('head -5 /skills/change-prices-and-stock/SKILL.md');
check('the merchant skills are in /skills', /name: change-prices-and-stock/.test(skill.text), skill.text);

const kept = await run('echo kept > ~/work/note.txt && cat ~/work/note.txt');
const again = await run('cat ~/work/note.txt');
check('one computer per chat, kept between commands', kept.text.trim() === 'kept' && again.text.trim() === 'kept', again.text);

const tokenRun = await run('printf %s "$KABOO_WORKSPACE_TOKEN"');
const token = tokenRun.text.trim();
const afterwards = await fetch(`${commerce}/api/agent/computer/graphql`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ query: '{ me { id } }' }) });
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

const refused = await run('verb=update; eos products $verb');
check('a call not written literally is refused before running', refused.result.isError && /written literally/.test(refused.text), refused.text);

await client.close();
console.log(failures ? `${failures} checks failed` : 'All workspace checks passed');
process.exitCode = failures ? 1 : 0;
