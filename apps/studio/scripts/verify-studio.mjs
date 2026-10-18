import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'verify-studio';
const person = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const SKIP = new Set(['node_modules', 'build', '.react-router', 'project.json']);
const steps = [];

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

async function call(method, route, body) {
  const response = await fetch(`${base}/internal/studio${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-internal-key': key, 'x-studio-store': store },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  if (!response.ok) throw new Error(`${method} ${route} → ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function step(name, work) {
  const started = performance.now();
  await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)`);
}

async function templateFiles() {
  const files = {};
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name) || (entry.name === '.studio' && prefix)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else files[`${prefix}${entry.name}`] = await readFile(full, 'utf8');
    }
  }
  await walk(path.join(repo, 'templates/storefront'), '');
  return files;
}

const sha = text => createHash('sha256').update(text).digest('hex');
let design;
let firstTree;

await step('create a design from files', async () => {
  design = await call('POST', '/designs', { store, name: 'Verify design', actor: person, from: { kind: 'files', files: await templateFiles() } });
  assert.equal(design.headVersion, 1);
  firstTree = design.draftTree;
});

await step('the internal key is required', async () => {
  const response = await fetch(`${base}/internal/studio/designs`, { headers: { 'x-studio-store': store } });
  assert.equal(response.status, 401);
});

await step('another store cannot read the design', async () => {
  const response = await fetch(`${base}/internal/studio/designs/${design.id}`, { headers: { 'x-internal-key': key, 'x-studio-store': 'someone-else' } });
  assert.equal(response.status, 404);
});

await step('a terminal command edits a block and the draft moves (starts the session)', async () => {
  const result = await call('POST', `/designs/${design.id}/command`, {
    actor: { kind: 'builder', name: 'Builder', runId: 'verify-run-1', actingFor: 'verify-1' },
    command: "sed -i 's/tracking-tight md:text-6xl/tracking-tighter md:text-6xl/' app/blocks/Hero.tsx && grep -c tracking-tighter app/blocks/Hero.tsx",
  });
  assert.deepEqual(result.changed, ['app/blocks/Hero.tsx']);
  assert.equal(result.command.exitCode, 0);
  assert.ok(result.draft && result.draft !== firstTree);
  assert.deepEqual(result.compileErrors, []);
});

await step('a second command in the warm session', async () => {
  const result = await call('POST', `/designs/${design.id}/command`, {
    actor: { kind: 'builder', name: 'Builder', runId: 'verify-run-1', actingFor: 'verify-1' },
    command: "printf 'export const tagline = \"Made in Leeds\";\\n' > app/tagline.ts",
  });
  assert.deepEqual(result.changed, ['app/tagline.ts']);
});

await step('a person cannot save while the builder holds the design', async () => {
  const tree = await call('GET', `/designs/${design.id}/tree`);
  const entry = tree.files.find(file => file.path === 'app/tagline.ts');
  const response = await fetch(`${base}/internal/studio/designs/${design.id}/files`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': key, 'x-studio-store': store },
    body: JSON.stringify({ actor: person, files: [{ path: 'app/tagline.ts', contents: 'export const tagline = "x";\n', baseHash: entry.hash }] }),
  });
  assert.equal(response.status, 409);
});

await step('a protected file is put back', async () => {
  const result = await call('POST', `/designs/${design.id}/command`, {
    actor: { kind: 'builder', name: 'Builder', runId: 'verify-run-1', actingFor: 'verify-1' },
    command: 'echo "// changed" >> app/root.tsx && rm react-router.config.ts',
  });
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.refused.map(entry => entry.path).sort(), ['app/root.tsx', 'react-router.config.ts']);
  const check = await call('POST', `/designs/${design.id}/command`, {
    actor: { kind: 'builder', name: 'Builder', runId: 'verify-run-1', actingFor: 'verify-1' },
    command: 'tail -c 40 app/root.tsx; test -f react-router.config.ts && echo present',
  });
  assert.doesNotMatch(check.command.output, /changed/);
  assert.match(check.command.output, /present/);
});

await step('a large photo is refused', async () => {
  const result = await call('POST', `/designs/${design.id}/command`, {
    actor: { kind: 'builder', name: 'Builder', runId: 'verify-run-1', actingFor: 'verify-1' },
    command: 'head -c 300000 /dev/urandom > public/hero.jpg',
  });
  assert.deepEqual(result.refused.map(entry => entry.path), ['public/hero.jpg']);
  const tree = await call('GET', `/designs/${design.id}/tree`);
  assert.ok(!tree.files.some(file => file.path === 'public/hero.jpg'));
});

let builderVersion;
await step('the run ends with one version', async () => {
  const ended = await call('POST', `/designs/${design.id}/run-ended`, {
    actor: { kind: 'builder', name: 'Builder', runId: 'verify-run-1', actingFor: 'verify-1', recipe: 'storefront-edit' },
    summary: 'Tighter hero heading and a tagline',
    outcome: 'finished',
  });
  builderVersion = ended.version;
  assert.equal(builderVersion.number, 2);
  assert.equal(builderVersion.author.recipe, 'storefront-edit');
});

await step('a Code tab save writes, versions and spots conflicts', async () => {
  const tree = await call('GET', `/designs/${design.id}/tree`);
  const entry = tree.files.find(file => file.path === 'app/tagline.ts');
  const { blobs } = await call('POST', `/designs/${design.id}/blobs`, { hashes: [entry.hash] });
  assert.match(blobs[entry.hash].text, /Made in Leeds/);
  const saved = await call('POST', `/designs/${design.id}/files`, {
    actor: person,
    files: [
      { path: 'app/tagline.ts', contents: 'export const tagline = "Made in Leeds, worn everywhere";\n', baseHash: entry.hash },
      { path: 'app/blocks/Faq.tsx', contents: '// stale\n', baseHash: sha('not the current file') },
    ],
  });
  assert.deepEqual(saved.conflicts, ['app/blocks/Faq.tsx']);
  assert.deepEqual(saved.result.changed, ['app/tagline.ts']);
  assert.equal(saved.version.number, 3);
  assert.equal(saved.version.author.kind, 'person');
});

await step('restoring version 1 brings back the original tree', async () => {
  const { version } = await call('POST', `/designs/${design.id}/restore`, { actor: person, version: 1 });
  assert.equal(version.number, 4);
  assert.equal(version.tree, firstTree);
  const versions = await call('GET', `/designs/${design.id}/versions`);
  assert.deepEqual(versions.map(v => v.number), [4, 3, 2, 1]);
});

await step('the code downloads as a zip', async () => {
  const zip = await call('GET', `/designs/${design.id}/archive?version=2`);
  const files = unzipSync(new Uint8Array(zip));
  const hero = Object.keys(files).find(file => file.endsWith('app/blocks/Hero.tsx'));
  assert.match(Buffer.from(files[hero]).toString('utf8'), /tracking-tighter/);
});

await step('archiving hides the design from the list', async () => {
  await call('PATCH', `/designs/${design.id}`, { status: 'archived' });
  const list = await call('GET', '/designs');
  assert.ok(!list.some(entry => entry.id === design.id));
});

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
