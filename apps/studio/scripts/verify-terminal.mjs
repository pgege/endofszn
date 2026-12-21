import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { studioGraph } from './studio-graph.mjs';

const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'northside';
const owner = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const runId = `verify-terminal-${Date.now()}`;
const assistant = { kind: 'assistant', name: 'Assistant', personId: 'verify-1', actingFor: 'Verify Owner', runId };
const steps = [];

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base, key });
const as = actor => (query, variables) => graph(query, variables, { store, actor });
const previewLink = async () => (await as(owner)('query($design: String!) { studioDesignPreview(design: $design) { url } }', { design: design.id })).studioDesignPreview;
const endRun = () => as(assistant)('mutation { endStudioRun(outcome: "finished") { version { number } } }');
const archive = () => as(owner)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id });

async function step(name, work) {
  const started = performance.now();
  const detail = await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${detail}` : ''}`);
}

const design = (await as(owner)('mutation { createStudioDesign(name: "Terminal check", brand: { primary: "#7C2D12" }) { id } }')).createStudioDesign;

async function terminal(command) {
  try {
    const { runStudioCommand } = await as(assistant)('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { output summary } }', { design: design.id, command });
    return { text: runStudioCommand.output, isError: false, label: runStudioCommand.summary };
  } catch (error) {
    if (!error.code) throw error;
    return { text: error.message, isError: true, label: null };
  }
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto((await previewLink()).url);
  await page.locator('main h1').first().waitFor({ timeout: 60_000 });

  await step('an edit comes back with the files, the draft, the rendered preview, types and lint', async () => {
    const answer = await terminal("sed -i 's/tracking-tight md:text-6xl/tracking-tighter md:text-7xl/' app/blocks/Hero.tsx");
    assert.equal(answer.isError, false);
    assert.match(answer.text, /^\(no output\)\n— exit 0 in \d+\.\d s/m);
    assert.match(answer.text, /Changed: app\/blocks\/Hero\.tsx/);
    assert.match(answer.text, /Draft: [0-9a-f]{8} \(was [0-9a-f]{8}\)/);
    assert.match(answer.text, /Preview: (rendered [0-9a-f]{8} on \/ in \d+ ms, no errors|updated to [0-9a-f]{8})/);
    assert.match(answer.text, /Types: no errors/);
    assert.match(answer.text, /Lint \(changed files\): no errors/);
    assert.equal(answer.label, 'Edited Hero.tsx');
    return answer.text.split('\n').slice(2, 4).join(' | ');
  });

  // kaboo-studio's `studio` program runs inside the sandbox: the shell runs every command as written.
  await step('a shell line that also runs studio commands runs each part in order', async () => {
    const answer = await terminal('head -1 STOREFRONT.md; studio status');
    assert.equal(answer.isError, false);
    assert.match(answer.text, /Template \d+\.\d+\.\d+, kit \S+/);
    assert.match(answer.text, /— exit 0 in/);
  });

  await step('studio runs after a heredoc, and sees the file the heredoc wrote', async () => {
    const answer = await terminal("cat > NOTES.md <<'EOF'\n# Notes\nstudio status is only text in here\nEOF\nstudio diff NOTES.md");
    assert.doesNotMatch(answer.text, /command not found/);
    assert.match(answer.text, /^\+# Notes$/m);
    await terminal('rm NOTES.md');
  });

  await step('studio output goes through pipes, and its exit code drives || and &&', async () => {
    const piped = await terminal('studio status | grep -c "^Template"');
    assert.match(piped.text, /^1$/m);
    const failed = await terminal('studio restore nope || echo "restore refused"');
    assert.match(failed.text, /Say which version: studio restore 12\nrestore refused/);
    const loop = await terminal('for n in 1 2; do studio versions --limit 1 | head -c 2; echo " $n"; done');
    assert.match(loop.text, /^v1 1\nv1 2$/m);
  });

  await step('type errors anywhere in the project come back', async () => {
    const answer = await terminal("printf 'export const price: number = \"free\";\\n' > app/lib/price.ts");
    assert.match(answer.text, /Types: 1 error\n {2}app\/lib\/price\.ts:1:\d+ TS2322 /);
    await terminal('rm app/lib/price.ts');
  });

  await step('lint errors in the changed files come back, including accessibility', async () => {
    const answer = await terminal("sed -i 's#<section className=\"bg-inverse text-inverse-foreground\">#<section className=\"bg-inverse text-inverse-foreground\"><img src=\"/studio/sample.svg\" />#' app/blocks/Hero.tsx");
    assert.match(answer.text, /Lint \(changed files\): \d+ errors?\n {2}app\/blocks\/Hero\.tsx:\d+:\d+ jsx-a11y\/alt-text/);
    await terminal("sed -i 's#<img src=\"/studio/sample.svg\" />##' app/blocks/Hero.tsx");
  });

  await step('a picture from another site comes back as a fault that says why and what to do', async () => {
    const answer = await terminal(`sed -i 's#<section className="bg-inverse text-inverse-foreground">#<section className="bg-inverse text-inverse-foreground"><img src="https://images.example.com/hero.jpg" alt="Hero" />#' app/blocks/Hero.tsx`);
    // kaboo-studio 0.2.6+: the command doesn't wait for the page; health draws it and lists its faults.
    let faults = [];
    for (const started = Date.now(); Date.now() - started < 30_000; await new Promise(resolve => setTimeout(resolve, 1000))) {
      faults = (await as(owner)('query($design: String!) { studioDesignHealth(design: $design) { faults } }', { design: design.id })).studioDesignHealth.faults;
      if (faults.some(fault => fault.includes('images.example.com'))) break;
    }
    assert.ok(faults.some(fault => /The picture https:\/\/images\.example\.com\/hero\.jpg .*importAssetFromUrl/.test(fault)), `${answer.text}\n${faults.join(' | ')}`);
    await terminal(`sed -i 's#<img src="https://images.example.com/hero.jpg" alt="Hero" />##' app/blocks/Hero.tsx`);
  });

  await step('the design health names what is left, and clears once it is fixed', async () => {
    const health = async () => (await as(owner)('query($design: String!) { studioDesignHealth(design: $design) { ok diagnosed problems draft } }', { design: design.id })).studioDesignHealth;
    // Health is assembled in the background since kaboo-studio 0.2.6: ask until it speaks for the draft the command made.
    const draftOf = result => result.text.match(/Draft: ([0-9a-f]{8})/)?.[1] ?? '';
    const settled = async (result, done) => {
      const draft = draftOf(result);
      let answer = await health();
      for (const started = Date.now(); !(draft && answer.draft.startsWith(draft) && done(answer)) && Date.now() - started < 90_000; answer = await health()) await new Promise(resolve => setTimeout(resolve, 1000));
      return answer;
    };
    const wrote = await terminal("printf 'export const price: number = \"free\";\\n' > app/lib/price.ts");
    const broken = await settled(wrote, answer => answer.problems.length > 0);
    assert.equal(broken.ok, false);
    assert.equal(broken.diagnosed, true);
    assert.ok(broken.problems.some(problem => /^Type error in app\/lib\/price\.ts:1: /.test(problem)), broken.problems.join(' | '));
    const removed = await terminal('rm app/lib/price.ts');
    const fixed = await settled(removed, answer => answer.ok);
    assert.equal(fixed.ok, true, fixed.problems.join(' | '));
  });

  await step('studio diff shows the change against the latest version, from the store', async () => {
    const answer = await terminal('studio diff');
    assert.match(answer.text, /1 file changed since version 1/);
    assert.match(answer.text, /^-.*tracking-tight md:text-6xl/m);
    assert.match(answer.text, /^\+.*tracking-tighter md:text-7xl/m);
  });

  await step('studio save, versions and status work on the version store', async () => {
    assert.match((await terminal('studio save "Tighter hero heading"')).text, /^Saved version 2: Tighter hero heading$/);
    assert.match((await terminal('studio save')).text, /Nothing to save/);
    const versions = (await terminal('studio versions')).text.split('\n');
    assert.match(versions[0], /^v2 · .* · Assistant for Verify Owner · Tighter hero heading/);
    assert.match(versions[1], /^v1 · .* · Verify Owner · Created from the storefront template/);
    assert.match((await terminal('studio status')).text, /Design "Terminal check" \(id [0-9a-f-]{36}\) in northside \(active\)\nDraft [0-9a-f]{8}; latest version 2/);
  });

  await step('long output keeps its head, tail and error lines', async () => {
    const answer = await terminal('for i in $(seq 1 3000); do echo "line $i"; if [ $i = 1500 ]; then echo "error: something broke at 1500" >&2; fi; done; seq 3001 3010');
    assert.match(answer.text, /lines left out, keeping 1 that mention errors:\nerror: something broke at 1500/);
    assert.match(answer.text, /^line 1$/m);
    assert.match(answer.text, /^3010$/m);
    assert.match(answer.text, /No files changed\./);
  });

  await step('failing commands report their exit code', async () => {
    const answer = await terminal('ls no-such-folder');
    assert.match(answer.text, /— exit 2 in/);
    assert.equal(answer.label, 'Looked at the code');
  });

  await step('long commands run in the background and can be followed', async () => {
    const started = await terminal('studio bg "sleep 1; echo built > app/built.txt; echo done"');
    const task = started.text.match(/Started task ([0-9a-f]{6})/)[1];
    let status = '';
    for (let attempt = 0; attempt < 20 && !/finished/.test(status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      status = (await terminal(`studio bg-status ${task}`)).text;
    }
    assert.match(status, /done\n— finished with exit 0/);
    const next = await terminal('true');
    assert.match(next.text, /Changed: app\/built\.txt/);
  });

  await step('studio restore makes an older version the draft again, as a new version', async () => {
    const answer = await terminal('studio restore 1');
    assert.match(answer.text, /^Restored version 1 as version 3\./);
    await page.waitForFunction(() => document.querySelector('main h1')?.className.includes('md:text-6xl'));
  });

  await step('unknown studio commands explain themselves', async () => {
    const answer = await terminal('studio frobnicate');
    assert.equal(answer.isError, true);
    assert.match(answer.text, /There is no studio frobnicate command/);
    assert.match(answer.text, /studio diff/);
  });
} finally {
  await browser.close();
  await endRun().catch(() => undefined);
  await archive().catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
