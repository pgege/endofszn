import { spawn } from 'node:child_process';

const SCRIPTS = ['verify-studio', 'verify-templates', 'verify-preview', 'verify-terminal', 'verify-browser', 'verify-assistant', 'verify-studio-page', 'verify-deployments'];
const only = process.argv.slice(2);
const unknown = only.filter(name => !SCRIPTS.includes(name));
if (unknown.length) {
  console.error(`Unknown verify scripts: ${unknown.join(', ')}. They are: ${SCRIPTS.join(', ')}`);
  process.exit(2);
}

const results = [];
for (const name of only.length ? SCRIPTS.filter(script => only.includes(script)) : SCRIPTS) {
  console.log(`\n== ${name}`);
  const started = Date.now();
  const code = await new Promise(resolve => spawn(process.execPath, [`./scripts/${name}.mjs`], { stdio: 'inherit' }).on('close', resolve));
  results.push({ name, ok: code === 0, seconds: Math.round((Date.now() - started) / 1000) });
}

console.log('\n== summary');
for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name} (${result.seconds} s)`);
const failed = results.filter(result => !result.ok).length;
console.log(failed ? `${failed} of ${results.length} failed` : `All ${results.length} passed`);
process.exit(failed ? 1 : 0);
