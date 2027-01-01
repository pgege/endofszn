#!/usr/bin/env node
// Storefront designs as git, end to end on the local stack: created from the template with the store's brand, edited
// in the dashboard's way (saveArtifactFiles into a change request), worked on with git from the agent's computer
// (its command token as the password), merged as a version, published, and the rules that hold it together.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const workspace = process.env.WORKSPACE_URL ?? 'http://localhost:3106';
const key = process.env.COMMERCE_INTERNAL_KEY ?? '';
const store = process.env.STORE ?? 'northside';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).slice(0, 200).replace(/\n/g, ' | ')})` : ''}`);
  if (!ok) failures++;
};

const owner = await signInWithTestIssuer({ api: 'admin-api', email: `admin@${store}.test` });
const storefront = await fetch(`${commerce}/api/commerce/storefront?store=${store}`).then(response => response.json());
async function admin(query, variables = {}, token = owner.token) {
  const response = await fetch(`${commerce}/admin-api`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'vendure-token': storefront.token }, body: JSON.stringify({ query, variables }) });
  return response.json();
}

const name = `Verify ${new Date().toISOString().slice(11, 19)}`;
const created = await admin('mutation($name: String!) { createArtifact(name: $name) { id name gitUrl versions { number } files { path } } }', { name });
const design = created.data?.createArtifact;
check('a new design starts from the template as v1', design?.versions?.[0]?.number === 1 && design.files.some(file => file.path === 'app/root.tsx'), JSON.stringify(created.errors ?? design?.files?.length));
const css = await admin('query($id: String!) { artifact(id: $id) { file(path: "app/styles/app.css") } }', { id: design.id });
check('the CSS tokens are there to seed from the brand', /--primary:/.test(css.data?.artifact?.file ?? ''));

const opened = await admin('mutation($id: String!) { openChangeRequest(artifactId: $id, title: "Warmer hero copy") { number branch } }', { id: design.id });
const cr = opened.data?.openChangeRequest;
check('a change request is its own branch', /^cr\/1-warmer-hero-copy$/.test(cr?.branch ?? ''), JSON.stringify(opened.errors ?? cr));
const saved = await admin(
  'mutation($id: String!, $n: Int!) { saveArtifactFiles(artifactId: $id, changeRequest: $n, message: "Edit the notes", files: [{ path: "DESIGN.md", content: "# Notes\\n\\nWarmer.\\n" }]) { number head } }',
  { id: design.id, n: cr.number },
);
check('a dashboard edit is one commit on the change request', /^[0-9a-f]{40}$/.test(saved.data?.saveArtifactFiles?.head ?? ''), JSON.stringify(saved.errors));
const locked = await admin('mutation($id: String!, $n: Int!) { saveArtifactFiles(artifactId: $id, changeRequest: $n, message: "Root", files: [{ path: "app/root.tsx", content: "x" }]) { number } }', { id: design.id, n: cr.number });
check("the template's protected files are kept as they are", /kept as it is/.test(locked.errors?.[0]?.message ?? ''), locked.errors?.[0]?.message);
const picture = await admin('mutation($id: String!, $n: Int!) { saveArtifactFiles(artifactId: $id, changeRequest: $n, message: "Logo", files: [{ path: "public/logo.png", content: "x" }]) { number } }', { id: design.id, n: cr.number });
check('pictures are refused in a design (they live in the store as files)', /can't be in this repository/.test(picture.errors?.[0]?.message ?? ''), picture.errors?.[0]?.message);

// The agent's computer: git with the command token.
const conversation = `verify-designs-${randomUUID()}`;
const issued = await fetch(`${commerce}/internal/assistant-sessions`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-key': key }, body: JSON.stringify({ session: owner.token, actor: 'merchant-assistant', conversation, store: storefront.token }) }).then(response => response.json());
const client = new Client({ name: 'verify-designs', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${workspace}/api/agent/workspace/mcp`)));
const run = async command => {
  const result = await client.callTool({ name: 'sandbox_run', arguments: { command }, _meta: { 'endofszn/assistantSession': issued.token, 'endofszn/runId': randomUUID(), toolCallId: randomUUID() } });
  return result.content.filter(item => item.type === 'text').map(item => item.text).join('\n');
};
const cloned = await run(`rm -rf ~/work/d && git clone -q ${design.gitUrl} ~/work/d && cd ~/work/d && git checkout -q ${cr.branch} && cat DESIGN.md`);
check('the computer clones the design with its command token', /Warmer\./.test(cloned), cloned);
const pushed = await run(`cd ~/work/d && echo "Pushed from the computer." >> DESIGN.md && git -c user.name=Assistant -c user.email=assistant@endofszn.invalid commit -qam "From the computer" && git push origin HEAD 2>&1; echo "exit $?"`);
check('the computer pushes to its change request', /exit 0/.test(pushed), pushed);
check('the push returns at once, with its checks started as a task', /remote: Checking draft \d+ at [0-9a-f]{7} and building its preview \(task \d+\)/.test(pushed), pushed);
const whole = await run(`eos designs screenshot --artifact-id ${design.id} --revision cr/${cr.number} --full-page true -q && eos designs screenshot --artifact-id ${design.id} --revision cr/${cr.number} --selector footer -q`);
check('screenshots of the whole page and of one element', (whole.match(/\.jpg/g) ?? []).length === 2, whole);
// Any screen: the kinds at their usual sizes (phones and tablets at double density), or any width and height.
const sized = await run(
  `for s in "--device tablet" "--device wide" "--device phone --width 360" "--width 1440 --height 900"; do identify -format "%w %h\\n" "$(eos designs screenshot --artifact-id ${design.id} --revision cr/${cr.number} $s -q)"; done`,
);
check('screenshots on a tablet, a wide screen, a 360-wide phone and a custom size', sized.trim() === '1668 2388\n1920 1080\n720 1688\n1440 900', sized);
const unknown = await run(`eos designs screenshot --artifact-id ${design.id} --revision cr/${cr.number} --device watch -q`);
check('an unknown screen is refused with the ones there are', /no watch screen: use phone, tablet, laptop, desktop, wide/.test(unknown), unknown);
const toMain = await run(`cd ~/work/d && git push origin HEAD:main 2>&1; echo "exit $?"`);
check('pushing to main is refused (main moves only by merging)', /refused: main moves only by merging/.test(toMain) && !/exit 0/.test(toMain), toMain);
const anonymous = await fetch(`${design.gitUrl.replace('host.docker.internal', 'localhost')}/info/refs?service=git-upload-pack`);
check('git without a running command token is refused', anonymous.status === 401, anonymous.status);
await client.close();

const merged = await admin('mutation($id: String!, $n: Int!) { mergeChangeRequest(artifactId: $id, number: $n) { merged reason version { number title } } }', { id: design.id, n: cr.number });
check('merging lands the change request as v2', merged.data?.mergeChangeRequest?.version?.number === 2, JSON.stringify(merged.errors ?? merged.data));
const onMain = await admin('query($id: String!) { artifact(id: $id) { file(path: "DESIGN.md") changeRequests { number status mergedVersion } } }', { id: design.id });
check("main has both the dashboard's and the computer's edits", /Warmer\.\n\s*Pushed from the computer\./.test(onMain.data?.artifact?.file ?? ''), onMain.data?.artifact?.file);
const checksOfV2 = await admin('query($id: String!) { artifact(id: $id) { versions { number checks(tier: "merge") { name status blocks } } } }', { id: design.id });
const mergeChecks = checksOfV2.data?.artifact?.versions?.find(item => item.number === 2)?.checks ?? [];
check('the merge ran the type check and the production build on the combined result', ['type check', 'production build'].every(name => mergeChecks.some(item => item.name === name && item.status === 'passed' && item.blocks)), JSON.stringify(mergeChecks));
let previewUrl = null;
for (let attempt = 0; attempt < 60 && !previewUrl; attempt++) {
  previewUrl = (await admin('query($id: String!) { artifact(id: $id) { versions { number previewUrl } } }', { id: design.id })).data?.artifact?.versions?.find(item => item.number === 2)?.previewUrl ?? null;
  if (!previewUrl) await new Promise(resolve => setTimeout(resolve, 3000));
}
const previewPage = previewUrl ? await fetch(previewUrl).then(response => response.text()) : '';
check('the new version gets a preview that serves the storefront', /<html/i.test(previewPage), previewUrl);
const published = await admin('mutation($id: String!) { setLiveVersion(artifactId: $id, version: 2) { version artifact { name } setBy } }', { id: design.id });
check('publishing points the store at the version', published.data?.setLiveVersion?.version === 2, JSON.stringify(published.errors ?? published.data));
const live = await admin('{ liveVersion { version artifact { id } } }');
const liveChecks = await admin('query($id: String!) { artifact(id: $id) { versions { number checks(tier: "live") { name status overridable } } } }', { id: design.id });
const live2 = liveChecks.data?.artifact?.versions?.find(item => item.number === 2)?.checks ?? [];
check('going live ran the security scan (never overridable) and the page checks', live2.some(item => item.name === 'security scan' && !item.overridable) && live2.some(item => item.name === 'pages' && item.overridable), JSON.stringify(live2));
check('the live pointer says so', live.data?.liveVersion?.artifact?.id === design.id && live.data.liveVersion.version === 2);
const activity = await admin('{ storeActivity(options: { take: 12 }) { items { summary source } } }');
check(
  "each step is in the activity log, the computer's push as the assistant's",
  ['Created the storefront design', 'Merged change request 1', 'Put version 2'].every(text => JSON.stringify(activity.data ?? activity.errors).includes(text)) &&
    (activity.data?.storeActivity?.items ?? []).some(item => /Pushed work to change request 1/.test(item.summary) && item.source === 'assistant'),
  JSON.stringify(activity.errors ?? activity.data?.storeActivity?.items?.map(item => `${item.source}: ${item.summary}`)).slice(0, 400),
);

// Auto-publish: off by default; on, a merged version of the live design goes live when its checks pass.
const settings = await admin('{ artifactSettings { autoPublish } }');
check('auto-publish is off by default', settings.data?.artifactSettings?.autoPublish === false, JSON.stringify(settings));
await admin('mutation { updateArtifactSettings(autoPublish: true) { autoPublish } }');
const next = await admin('mutation($id: String!) { saveArtifactFiles(artifactId: $id, message: "Auto", files: [{ path: "DESIGN.md", content: "# Notes\\n\\nAuto.\\n" }]) { number } }', { id: design.id });
const auto = await admin('mutation($id: String!, $n: Int!) { mergeChangeRequest(artifactId: $id, number: $n) { merged published version { number } } }', { id: design.id, n: next.data?.saveArtifactFiles?.number });
const liveNow = await admin('{ liveVersion { version } }');
await admin('mutation { updateArtifactSettings(autoPublish: false) { autoPublish } }');
check('with auto-publish on, the merged version went live by itself', auto.data?.mergeChangeRequest?.published === true && liveNow.data?.liveVersion?.version === auto.data?.mergeChangeRequest?.version?.number, JSON.stringify(auto.errors ?? auto.data));

console.log(failures ? `${failures} checks failed` : 'All design checks passed');
process.exitCode = failures ? 1 : 0;
