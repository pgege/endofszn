import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [name, ...value] = arg.replace(/^--/, '').split('=');
    return [name, value.join('=')];
  }),
);

const escape = text => String(text).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

async function load(dir) {
  return JSON.parse(await readFile(path.join(here, 'results', dir, 'results.json'), 'utf8'));
}

if (options.record) {
  const choices = JSON.parse(await readFile(path.resolve(options.record), 'utf8'));
  const [a, b] = await Promise.all([load(choices.a), load(choices.b)]);
  const rubricOf = (report, id) => report.results.find(result => result.id === id)?.rubric?.mean ?? null;
  let agree = 0;
  let counted = 0;
  for (const [task, choice] of Object.entries(choices.choices)) {
    const ra = rubricOf(a, task);
    const rb = rubricOf(b, task);
    if (choice === 'same' || ra === null || rb === null || ra === rb) continue;
    counted++;
    if ((choice === 'a') === ra > rb) agree++;
  }
  const historyPath = path.join(here, 'human.json');
  const history = await readFile(historyPath, 'utf8').then(JSON.parse, () => []);
  history.push({ recordedAt: new Date().toISOString(), ...choices, rubricAgreement: counted ? agree / counted : null });
  await writeFile(historyPath, JSON.stringify(history, null, 2));
  process.stdout.write(`Recorded ${Object.keys(choices.choices).length} choices; the rubric agreed with people on ${agree} of ${counted}.\n`);
} else {
  if (!options.a || !options.b) throw new Error('Use --a=<results folder> --b=<results folder>, or --record=<choices.json>');
  const [a, b] = await Promise.all([load(options.a), load(options.b)]);
  const sections = [];
  for (const result of a.results.filter(entry => !entry.skipped)) {
    const other = b.results.find(entry => entry.id === result.id && !entry.skipped);
    if (!other) continue;
    const shots = (await readdir(path.join(here, 'results', options.a, result.id)).catch(() => [])).filter(file => file.endsWith('.jpg'));
    const flip = Math.random() < 0.5;
    const [left, right] = flip ? [options.b, options.a] : [options.a, options.b];
    sections.push(`<section data-task="${escape(result.id)}" data-left="${flip ? 'b' : 'a'}">
  <h2>${escape(result.id)}</h2>
  ${shots.map(file => `<div class="pair"><img src="${escape(`${left}/${result.id}/${file}`)}" alt="Left: ${escape(file)}"><img src="${escape(`${right}/${result.id}/${file}`)}" alt="Right: ${escape(file)}"></div>`).join('\n  ')}
  <fieldset><legend>Which is the better storefront?</legend>
    <label><input type="radio" name="${escape(result.id)}" value="left"> Left</label>
    <label><input type="radio" name="${escape(result.id)}" value="right"> Right</label>
    <label><input type="radio" name="${escape(result.id)}" value="same"> About the same</label>
  </fieldset>
</section>`);
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Builder benchmark: compare</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:1400px;margin:2rem auto;padding:0 1rem}.pair{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin:1rem 0}.pair img{width:100%;border:1px solid #ddd}fieldset{margin:1rem 0 3rem}</style></head><body>
<h1>Which builder made the better storefront?</h1><p>The sides are shuffled per task. Choose for each, then download your choices and record them with <code>node bench/pairs.mjs --record=choices.json</code>.</p>
${sections.join('\n')}
<button type="button" id="save">Download choices</button>
<script>
document.getElementById('save').onclick = () => {
  const choices = {};
  for (const section of document.querySelectorAll('section')) {
    const picked = section.querySelector('input:checked');
    if (!picked) continue;
    const left = section.dataset.left;
    choices[section.dataset.task] = picked.value === 'same' ? 'same' : picked.value === 'left' ? left : left === 'a' ? 'b' : 'a';
  }
  const blob = new Blob([JSON.stringify({ a: ${JSON.stringify(options.a)}, b: ${JSON.stringify(options.b)}, choices }, null, 2)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'choices.json' });
  link.click();
};
</script></body></html>`;
  const out = path.join(here, 'results', `pairs-${options.a}-vs-${options.b}.html`);
  await writeFile(out, html);
  process.stdout.write(`${path.relative(process.cwd(), out)}\n`);
}
