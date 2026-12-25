// Checks design sandboxes the way the deployed studio uses them, from where it runs (yarn aws:sandbox <env> check
// runs this as a one-off task of the studio's own task definition, so it has the studio's network, role and env).
// A laptop's tunnel reaches E2B differently (localhost), so passing locally proves nothing about AWS.
//   1. E2B makes a sandbox from the studio's template, with the studio's network rules
//   2. the studio reaches it: a command runs, and a file goes in and comes back
//   3. from inside it: the studio's /_studio/sandbox/ route (the `studio` program), the package registry and the
//      studio bucket answer, and the rest of the internet doesn't
import { Sandbox } from 'e2b';

const env = process.env;
const allowOut = (env.STUDIO_E2B_ALLOW_OUT ?? '').split(',').map(host => host.trim()).filter(Boolean);
const results = [];
const check = async (name, run) => {
  const started = Date.now();
  try {
    const detail = await run();
    results.push(true);
    console.log(`PASS  ${name} (${Date.now() - started} ms)${detail ? `: ${detail}` : ''}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name}: ${error?.message ?? error}`);
  }
};
// The HTTP status a URL answers inside the sandbox with, or 000 when it can't be reached.
const status = async (sandbox, url, method = 'GET') =>
  (await sandbox.commands.run(`curl -s -m 10 -o /dev/null -w '%{http_code}' -X ${method} '${url}' || true`)).stdout.trim();

console.log(`E2B api ${env.E2B_API_URL}, sandboxes at <port>-<id>.${env.E2B_DOMAIN ?? '(E2B_DOMAIN unset)'}${env.E2B_SANDBOX_URL ? `, E2B_SANDBOX_URL ${env.E2B_SANDBOX_URL}` : ''}`);
let sandbox;
await check('E2B makes a sandbox from the template', async () => {
  sandbox = await Sandbox.create(env.STUDIO_E2B_TEMPLATE ?? 'kaboo-studio-sandbox', {
    timeoutMs: 120_000,
    metadata: { app: env.STUDIO_BRAND_ID ?? 'check', label: 'e2b-check' },
    network: allowOut.length ? { denyOut: ['0.0.0.0/0'], allowOut } : undefined,
  });
  return sandbox.sandboxId;
});
if (sandbox) {
  try {
    await check('a command runs in it', async () => {
      const { stdout } = await sandbox.commands.run('echo ok && node --version');
      if (!stdout.startsWith('ok')) throw new Error(`answered ${JSON.stringify(stdout)}`);
      return stdout.trim().split('\n')[1];
    });
    await check('a file goes in and comes back', async () => {
      await sandbox.files.write('/tmp/e2b-check.txt', 'written by the studio');
      const back = await sandbox.files.read('/tmp/e2b-check.txt');
      if (back !== 'written by the studio') throw new Error(`read back ${JSON.stringify(back)}`);
    });
    if (env.STUDIO_SANDBOX_URL) {
      await check("the studio's sandbox route answers from inside (401 without a token)", async () => {
        const code = await status(sandbox, `${env.STUDIO_SANDBOX_URL}/_studio/sandbox/command`, 'POST');
        if (code !== '401') throw new Error(`answered ${code}`);
        return code;
      });
    }
    if (env.STUDIO_NPM_REGISTRY) {
      await check('the package registry answers from inside', async () => {
        const code = await status(sandbox, env.STUDIO_NPM_REGISTRY);
        if (code === '000' || code.startsWith('5')) throw new Error(`answered ${code}`);
        return code;
      });
    }
    if (env.STUDIO_BUCKET) {
      await check('the studio bucket answers from inside', async () => {
        const code = await status(sandbox, `https://${env.STUDIO_BUCKET}.s3.${env.AWS_REGION ?? 'us-east-1'}.amazonaws.com/`);
        if (code === '000' || code.startsWith('5')) throw new Error(`answered ${code}`);
        return code;
      });
    }
    if (allowOut.length) {
      await check('the rest of the internet is out of reach', async () => {
        const code = await status(sandbox, 'https://example.com/');
        if (code !== '000') throw new Error(`example.com answered ${code}`);
      });
    }
  } finally {
    await Sandbox.kill(sandbox.sandboxId).catch(() => undefined);
  }
}

const failed = results.filter(ok => !ok).length;
console.log(failed ? `${failed} of ${results.length} failed` : `All ${results.length} passed`);
process.exit(failed ? 1 : 0);
