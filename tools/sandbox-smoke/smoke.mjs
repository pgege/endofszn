// Checks dev's E2B machine end to end from this computer. Needs `yarn aws:sandbox dev tunnel` running,
// which writes .env.sandbox.local. Prints one line per check; never prints the key.
//   cd tools/sandbox-smoke && npm install && npm run smoke
import { Sandbox } from 'e2b';

const REGISTRY = process.env.SANDBOX_REGISTRY_HOST
  ?? 'endofszn-dev-183631331595.d.codeartifact.us-east-1.amazonaws.com';
const TEMPLATE = process.env.SANDBOX_TEMPLATE ?? 'spike-react-router';
const APP = '/home/user/app';

let failed = 0;
const time = async (name, fn) => {
  const start = performance.now();
  try {
    const detail = await fn();
    console.log(`ok    ${name.padEnd(34)} ${Math.round(performance.now() - start)} ms${detail ? `  ${detail}` : ''}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name.padEnd(34)} ${String(error?.message ?? error).slice(0, 200)}`);
  }
};
// The HTTP status, or 'blocked' when no connection was made.
const code = async (sbx, url) => {
  const r = await sbx.commands.run(`curl -s -o /dev/null -m 5 -w "%{http_code}" ${url} || true`);
  const status = r.stdout.trim();
  return status === '' || status === '000' ? 'blocked' : status;
};

if (!process.env.E2B_API_KEY) {
  console.error('no .env.sandbox.local: run `yarn aws:sandbox dev tunnel` first');
  process.exit(1);
}

let sbx;
await time('create (registry only)', async () => {
  // No internet: only the package registry. The same rule kaboo-sandbox applies to every design sandbox.
  sbx = await Sandbox.create(TEMPLATE, {
    timeoutMs: 10 * 60_000,
    network: { denyOut: ['0.0.0.0/0'], allowOut: [REGISTRY] },
    metadata: { owner: process.env.USER ?? 'unknown', purpose: 'smoke' },
  });
  return sbx.sandboxId;
});
if (!sbx) process.exit(1);

await time('first command', async () => (await sbx.commands.run('echo ok')).stdout.trim());
await time('10 commands', async () => {
  for (let i = 0; i < 10; i++) await sbx.commands.run('true');
});
await time('write and read a file', async () => {
  await sbx.files.write(`${APP}/smoke.txt`, 'hello');
  return await sbx.files.read(`${APP}/smoke.txt`);
});
await time('internet is blocked', async () => {
  const status = await code(sbx, 'https://registry.npmjs.org/');
  if (status !== 'blocked') throw new Error(`npmjs answered ${status}`);
  return 'npmjs unreachable';
});
await time('registry is reachable', async () => {
  const status = await code(sbx, `https://${REGISTRY}/`);
  if (status === 'blocked') throw new Error('CodeArtifact unreachable');
  return `CodeArtifact answered ${status}`;
});
await time('type check (template tsc)', async () => {
  const r = await sbx.commands.run('npx react-router typegen >/dev/null 2>&1; tsc --noEmit -p . >/dev/null 2>&1; echo $?', { cwd: APP, timeoutMs: 120_000 });
  if (r.stdout.trim() !== '0') throw new Error(`tsc exit ${r.stdout.trim()}`);
});
await time('dev server first page', async () => {
  await sbx.commands.run('npx react-router dev --host 0.0.0.0 --port 5173 > /tmp/dev.log 2>&1', { cwd: APP, background: true });
  for (let i = 0; i < 120; i++) {
    if ((await code(sbx, 'http://127.0.0.1:5173/')) === '200') return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('dev server never answered');
});
const id = sbx.sandboxId;
await time('pause with memory', () => sbx.betaPause());
await time('resume', async () => {
  sbx = await Sandbox.connect(id, { timeoutMs: 10 * 60_000 });
});
await time('dev server still running', async () => {
  const status = await code(sbx, 'http://127.0.0.1:5173/');
  if (status !== '200') throw new Error(`answered ${status}`);
});
await time('kill', () => sbx.kill());

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
