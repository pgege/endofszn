import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { templateFiles as collectTemplate } from '../../../tools/studio-toolchain/template-files.mjs';
import { studioGraph } from './studio-graph.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'verify-studio';
const person = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const assistant = { kind: 'assistant', name: 'Assistant', runId: 'verify-run-1', actingFor: 'verify-1' };
const steps = [];

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base, key });
const as = actor => (query, variables) => graph(query, variables, { store, actor });
const DESIGN = 'id headVersion draftTree';
const COMMAND = 'mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { output exitCode changed draft diagnostics { kind message } refused { path } } }';
const run = async (actor, command) => (await as(actor)(COMMAND, { design: design.id, command })).runStudioCommand;
const files = async () => (await as(person)('query($design: String!) { studioDesignFiles(design: $design) { files { path hash } } }', { design: design.id })).studioDesignFiles.files;

async function step(name, work) {
  const started = performance.now();
  await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)`);
}

async function templateFiles() {
  const files = await collectTemplate(path.join(repo, 'templates/storefront'));
  return Object.fromEntries([...files].map(([file, bytes]) => [file, bytes.toString('utf8')]));
}

const sha = text => createHash('sha256').update(text).digest('hex');
let design;
let firstTree;

await step('create a design from files', async () => {
  design = (await as(person)(`mutation($name: String!, $files: JSON!) { importStudioDesign(name: $name, files: $files) { ${DESIGN} } }`, { name: 'Verify design', files: await templateFiles() })).importStudioDesign;
  assert.equal(design.headVersion, 1);
  firstTree = design.draftTree;
});

await step('the internal key is required', async () => {
  const response = await fetch(`${base}/internal/studio/graphql`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-store': store }, body: JSON.stringify({ query: '{ studioDesigns { id } }' }) });
  assert.equal(response.status, 401);
});

await step('another store cannot read the design', async () => {
  const found = await graph('query($id: String!) { studioDesign(id: $id) { id } }', { id: design.id }, { store: 'someone-else', actor: person });
  assert.equal(found.studioDesign, null);
});

await step('a terminal command edits a block and the draft moves (starts the session)', async () => {
  const result = await run(assistant, "sed -i 's/tracking-tight md:text-6xl/tracking-tighter md:text-6xl/' app/blocks/Hero.tsx && grep -c tracking-tighter app/blocks/Hero.tsx");
  assert.deepEqual(result.changed, ['app/blocks/Hero.tsx']);
  assert.equal(result.exitCode, 0);
  assert.ok(result.draft && result.draft !== firstTree);
  assert.deepEqual(result.diagnostics.filter(item => item.kind === 'compile'), []);
});

await step('a second command in the warm session', async () => {
  const result = await run(assistant, "printf 'export const tagline = \"Made in Leeds\";\\n' > app/tagline.ts");
  assert.deepEqual(result.changed, ['app/tagline.ts']);
});

await step('a person cannot save while the assistant holds the design', async () => {
  const entry = (await files()).find(file => file.path === 'app/tagline.ts');
  const refused = await as(person)('mutation($design: String!, $files: [StudioDesignFileInput!]!) { saveStudioDesignFiles(design: $design, files: $files) { changed } }', {
    design: design.id,
    files: [{ path: 'app/tagline.ts', contents: 'export const tagline = "x";\n', baseHash: entry.hash }],
  }).then(() => null, error => error);
  assert.equal(refused?.code, 'BUSY');
});

await step('a protected file is put back', async () => {
  const result = await run(assistant, 'echo "// changed" >> app/root.tsx && rm react-router.config.ts');
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.refused.map(entry => entry.path).sort(), ['app/root.tsx', 'react-router.config.ts']);
  const check = await run(assistant, 'tail -c 40 app/root.tsx; test -f react-router.config.ts && echo present');
  assert.doesNotMatch(check.output, /\/\/ changed/);
  assert.match(check.output, /present/);
});

await step('a large photo is refused', async () => {
  const result = await run(assistant, 'head -c 300000 /dev/urandom > public/hero.jpg');
  assert.deepEqual(result.refused.map(entry => entry.path), ['public/hero.jpg']);
  assert.ok(!(await files()).some(file => file.path === 'public/hero.jpg'));
});

let assistantVersion;
await step('the run ends with one version', async () => {
  const ended = await as({ ...assistant, recipe: 'storefront-edit' })('mutation($summary: String) { endStudioRun(summary: $summary, outcome: "finished") { design version { number author { kind recipe } } } }', {
    summary: 'Tighter hero heading and a tagline',
  });
  assert.deepEqual(ended.endStudioRun.map(entry => entry.design), [design.id]);
  assistantVersion = ended.endStudioRun[0].version;
  assert.equal(assistantVersion.number, 2);
  assert.equal(assistantVersion.author.recipe, 'storefront-edit');
});

await step('a Code tab save writes, versions and spots conflicts', async () => {
  const entry = (await files()).find(file => file.path === 'app/tagline.ts');
  const file = (await as(person)('query($design: String!) { studioDesignFile(design: $design, path: "app/tagline.ts") { text } }', { design: design.id })).studioDesignFile;
  assert.match(file.text, /Made in Leeds/);
  const saved = (
    await as(person)('mutation($design: String!, $files: [StudioDesignFileInput!]!) { saveStudioDesignFiles(design: $design, files: $files) { conflicts changed version { number author { kind } } } }', {
      design: design.id,
      files: [
        { path: 'app/tagline.ts', contents: 'export const tagline = "Made in Leeds, worn everywhere";\n', baseHash: entry.hash },
        { path: 'app/blocks/Faq.tsx', contents: '// stale\n', baseHash: sha('not the current file') },
      ],
    })
  ).saveStudioDesignFiles;
  assert.deepEqual(saved.conflicts, ['app/blocks/Faq.tsx']);
  assert.deepEqual(saved.changed, ['app/tagline.ts']);
  assert.equal(saved.version.number, 3);
  assert.equal(saved.version.author.kind, 'person');
});

await step('restoring version 1 brings back the original tree', async () => {
  const version = (await as(person)('mutation($design: String!) { restoreStudioDesignVersion(design: $design, version: 1) { number tree } }', { design: design.id })).restoreStudioDesignVersion;
  assert.equal(version.number, 4);
  assert.equal(version.tree, firstTree);
  const versions = (await as(person)('query($design: String!) { studioDesignVersions(design: $design) { number } }', { design: design.id })).studioDesignVersions;
  assert.deepEqual(versions.map(v => v.number), [4, 3, 2, 1]);
});

await step('the code downloads as a zip', async () => {
  const archive = (await as(person)('query($design: String!) { studioDesignCodeArchive(design: $design, version: 2) { base64 } }', { design: design.id })).studioDesignCodeArchive;
  const zipped = unzipSync(new Uint8Array(Buffer.from(archive.base64, 'base64')));
  const hero = Object.keys(zipped).find(file => file.endsWith('app/blocks/Hero.tsx'));
  assert.match(Buffer.from(zipped[hero]).toString('utf8'), /tracking-tighter/);
});

await step('one run that changes two designs ends with a version of each, found by its run', async () => {
  const other = (await as(person)(`mutation($name: String!, $files: JSON!) { importStudioDesign(name: $name, files: $files) { ${DESIGN} } }`, { name: 'Verify second design', files: await templateFiles() })).importStudioDesign;
  const run = { ...assistant, runId: `verify-run-multi-${Date.now()}` };
  for (const target of [design.id, other.id]) {
    await as(run)(COMMAND, { design: target, command: `printf 'export const run = "${run.runId}";\\n' > app/run.ts` });
  }
  const ended = (await as(run)('mutation { endStudioRun(outcome: "finished") { run design designName version { number message } } }')).endStudioRun;
  assert.deepEqual(ended.map(entry => entry.design).sort(), [design.id, other.id].sort());
  assert.ok(ended.every(entry => entry.run === run.runId && entry.version.message === 'Changes by Assistant'));
  const found = (await as(person)('query($runs: [String!]!) { studioRunVersions(runs: $runs) { design designName version { number } } }', { runs: [run.runId] })).studioRunVersions;
  assert.deepEqual(found.map(entry => entry.designName).sort(), ['Verify design', 'Verify second design']);
  const elsewhere = await graph('query($runs: [String!]!) { studioRunVersions(runs: $runs) { design } }', { runs: [run.runId] }, { store: 'someone-else', actor: person });
  assert.deepEqual(elsewhere.studioRunVersions, []);
  await as(person)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: other.id });
});

await step('archiving hides the design from the list', async () => {
  const { activity } = await as(person)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id });
  assert.deepEqual(activity.map(entry => entry.action), ['archived']);
  const list = (await as(person)('{ studioDesigns { id } }')).studioDesigns;
  assert.ok(!list.some(entry => entry.id === design.id));
});

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
