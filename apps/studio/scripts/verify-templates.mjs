import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { studioGraph } from './studio-graph.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'northside';
const storage = path.join(repo, process.env.STUDIO_STORAGE_DIR ?? 'apps/studio/static/storage');
const registry = 'http://localhost:4873';
const auth = '--//localhost:4873/:_authToken=local';
const owner = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const kitUpgrades = process.argv.includes('--kit-upgrade');
const steps = [];

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base, key });
const as = actor => (query, variables) => graph(query, variables, { store, actor });
const builder = runId => ({ kind: 'assistant', name: 'Builder', runId, actingFor: 'verify-1' });
const command = async (actor, line) => (await as(actor)('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { output changed } }', { design: design.id, command: line })).runStudioCommand;
const endRun = (actor, summary) => as(actor)('mutation($design: String!, $summary: String) { endStudioRun(design: $design, summary: $summary, outcome: "finished") { number } }', { design: design.id, summary });
const designNow = async () => (await as(owner)('query($id: String!) { studioDesign(id: $id) { kitVersion draftTree flags { kind details } } }', { id: design.id })).studioDesign;
const upgrade = async version => (await graph('mutation($version: String!, $designs: [String!]) { upgradeStudioKit(version: $version, designs: $designs) }', { version, designs: [design.id] })).upgradeStudioKit;

async function step(name, work) {
  const started = performance.now();
  await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)`);
}

async function fileOf(design, file) {
  return (await as(owner)('query($design: String!, $path: String!) { studioDesignFile(design: $design, path: $path) { text } }', { design: design.id, path: file })).studioDesignFile.text;
}

async function publishKit(version, change) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'kit-version-'));
  try {
    await run('yarn', ['workspace', '@endofszn/storefront-kit', 'build'], { cwd: repo });
    for (const item of ['package.json', 'dist', 'KIT.md']) await cp(path.join(repo, 'libs/storefront-kit', item), path.join(work, item), { recursive: true });
    const pkg = JSON.parse(await readFile(path.join(work, 'package.json'), 'utf8'));
    await writeFile(path.join(work, 'package.json'), JSON.stringify({ ...pkg, version }, null, 2));
    if (change) await change(work);
    await run('npm', ['unpublish', `@endofszn/storefront-kit@${version}`, '--force', `--registry=${registry}`, auth]).catch(() => undefined);
    await run('npm', ['publish', `--registry=${registry}`, auth], { cwd: work });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const release = (await graph('{ studioTemplate { version kitVersion template publishedAt } }')).studioTemplate;
let design;

await step('a new design is the latest template with the store’s brand', async () => {
  design = (
    await as(owner)('mutation($brand: StudioBrandInput) { createStudioDesign(name: "Brand seeded", brand: $brand) { id templateVersion kitVersion } }', {
      brand: { primary: '#1F4D3A', accent: '#C97836', headingFont: 'Georgia', bodyFont: 'Inter', radius: '4px' },
    })
  ).createStudioDesign;
  assert.equal(design.templateVersion, release.version);
  assert.equal(design.kitVersion, release.kitVersion);
  const css = await fileOf(design, 'app/styles/app.css');
  assert.match(css, /--primary: oklch\(0\.3\d\d 0\.0[5-7]\d 1[5-6]\d\.\d\);/);
  assert.match(css, /--primary-foreground: oklch\(0\.985/);
  assert.match(css, /--font-display: Georgia, 'Times New Roman', serif;/);
  assert.match(css, /--radius: 0\.25rem;/);
  assert.match(await fileOf(design, 'DESIGN.md'), /Seeded from the store's brand: primary #1F4D3A, accent #C97836/);
});

await step('a template update is staged in the session for a three-way merge', async () => {
  const pointer = path.join(storage, 'templates/storefront-latest.json');
  const original = await readFile(pointer);
  const work = await mkdtemp(path.join(os.tmpdir(), 'template-next-'));
  try {
    await run('tar', ['-xzf', path.join(storage, `templates/storefront-${release.version}.tar.gz`), '-C', work]);
    const faq = path.join(work, 'app/blocks/Faq.tsx');
    await writeFile(faq, `${await readFile(faq, 'utf8')}\nexport const faqVersion = 2;\n`);
    await writeFile(path.join(work, 'app/blocks/Banner.tsx'), 'export function Banner() {\n  return null;\n}\n');
    await run('tar', ['-czf', path.join(storage, 'templates/storefront-9.9.9.tar.gz'), '-C', work, '.']);
    await writeFile(pointer, JSON.stringify({ ...JSON.parse(original.toString('utf8')), version: '9.9.9' }));
    await command(builder('verify-edit'), "sed -i '1s/^/\\/\\/ Our own FAQ\\n/' app/blocks/Faq.tsx");
    await endRun(builder('verify-edit'), null);
    const staged = (await as(owner)('mutation($design: String!) { stageStudioTemplateMerge(design: $design) }', { design: design.id })).stageStudioTemplateMerge;
    assert.deepEqual(staged.changed, ['app/blocks/Faq.tsx']);
    assert.deepEqual(staged.added, ['app/blocks/Banner.tsx']);
    assert.deepEqual(staged.conflicts, []);
    const merge = await command(
      { ...builder('verify-merge'), recipe: 'update-from-template' },
      `cp ${staged.folder}/merged/app/blocks/Faq.tsx app/blocks/Faq.tsx && cp ${staged.folder}/latest/app/blocks/Banner.tsx app/blocks/ && head -n 1 app/blocks/Faq.tsx && tail -n 1 app/blocks/Faq.tsx`,
    );
    assert.deepEqual(merge.changed.sort(), ['app/blocks/Banner.tsx', 'app/blocks/Faq.tsx']);
    assert.match(merge.output, /Our own FAQ[\s\S]*faqVersion = 2/);
    await endRun(builder('verify-merge'), 'Brought in template 9.9.9');
    const finished = (await as(owner)('mutation($design: String!) { finishStudioTemplateMerge(design: $design) { templateVersion } }', { design: design.id })).finishStudioTemplateMerge;
    assert.equal(finished.templateVersion, '9.9.9');
  } finally {
    await writeFile(pointer, original);
    await rm(path.join(storage, 'templates/storefront-9.9.9.tar.gz'), { force: true });
    await rm(work, { recursive: true, force: true });
  }
});

if (kitUpgrades) {
  try {
    await step('a minor kit release passes its checks and is saved as a version', async () => {
      await publishKit('2.0.1');
      const { results } = await upgrade('2.0.1');
      assert.equal(results[0].outcome, 'upgraded', JSON.stringify(results[0]));
      const after = await designNow();
      assert.equal(after.kitVersion, '2.0.1');
      assert.match(await fileOf(design, 'package.json'), /"@endofszn\/storefront-kit": "2\.0\.1"/);
      const [latest] = (await as(owner)('query($design: String!) { studioDesignVersions(design: $design, take: 1) { message author { kind } } }', { design: design.id })).studioDesignVersions;
      assert.equal(latest.message, 'Updated the storefront kit to 2.0.1');
      assert.equal(latest.author.kind, 'platform');
    });

    await step('a kit release that breaks the design is undone and flagged for the builder', async () => {
      await publishKit('2.0.2', work => writeFile(path.join(work, 'dist/index.d.ts'), 'export {};\n'));
      const before = await designNow();
      const { results } = await upgrade('2.0.2');
      assert.equal(results[0].outcome, 'failed', JSON.stringify(results[0]));
      const after = await designNow();
      assert.equal(after.kitVersion, '2.0.1');
      assert.equal(after.draftTree, before.draftTree);
      assert.equal(after.flags[0].kind, 'kit-upgrade-failed');
      assert.ok(after.flags[0].details.length > 0);
    });

    await step('a major kit release is left to the builder', async () => {
      const { results } = await upgrade('3.0.0');
      assert.equal(results[0].outcome, 'skipped');
    });
  } finally {
    for (const version of ['2.0.1', '2.0.2']) await run('npm', ['unpublish', `@endofszn/storefront-kit@${version}`, '--force', `--registry=${registry}`, auth]).catch(() => undefined);
  }
}

await as(owner)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id });
console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
