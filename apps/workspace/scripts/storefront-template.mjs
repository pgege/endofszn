#!/usr/bin/env node
// Builds the E2B template storefront builds run in on AWS (the workspace service's checks, previews and publishing): the
// tools of the Docker build image (tools/storefront-toolchain), plus templates/storefront's node_modules for its lockfile, so a
// build needs no install. Ported from kaboo-studio's bin/e2b-template.mjs when the studio was retired.
//
//   node scripts/storefront-template.mjs [template dir, default ../../templates/storefront]
//
// Reads E2B_API_URL / E2B_API_KEY (and E2B_SANDBOX_URL), STOREFRONT_E2B_TEMPLATE (the name, default kaboo-studio-sandbox),
// STOREFRONT_NPM_REGISTRY, STOREFRONT_REGISTRY_SCOPES and, for CodeArtifact, STOREFRONT_CODEARTIFACT_DOMAIN / _OWNER / _REGION.
// Rebuild it when the template's lockfile changes; sandboxes with another lockfile still install as before.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { Template } from 'e2b';

const dir = path.resolve(process.argv[2] ?? '../../templates/storefront');
const name = process.env.STOREFRONT_E2B_TEMPLATE ?? 'kaboo-studio-sandbox';
const registry = process.env.STOREFRONT_NPM_REGISTRY ?? 'https://registry.npmjs.org/';
const scopes = (process.env.STOREFRONT_REGISTRY_SCOPES ?? '').split(',').map(scope => scope.trim()).filter(Boolean);
const ROOT = '/workspace/design';

async function registryToken() {
  const domain = process.env.STOREFRONT_CODEARTIFACT_DOMAIN;
  if (!domain) return null;
  const { CodeartifactClient, GetAuthorizationTokenCommand } = await import('@aws-sdk/client-codeartifact');
  const client = new CodeartifactClient({ region: process.env.STOREFRONT_CODEARTIFACT_REGION ?? process.env.AWS_REGION ?? 'us-east-1' });
  const result = await client.send(new GetAuthorizationTokenCommand({ domain, domainOwner: process.env.STOREFRONT_CODEARTIFACT_OWNER || undefined, durationSeconds: 900 }));
  return result.authorizationToken;
}

const lockfile = await readFile(path.join(dir, 'package-lock.json'));
const marker = createHash('sha256').update(lockfile).digest('hex');
const token = await registryToken();
const npmrc = [
  `registry=${registry}`,
  ...scopes.map(scope => `${scope}:registry=${registry}`),
  ...(token ? [`${registry.replace(/^https?:/, '')}:_authToken=${token}`] : []),
  'replace-registry-host=always',
  'audit=false',
  'fund=false',
].join('\n');

// The two files go in inline (gzipped, in chunks), not through the template file upload, which a self-hosted
// E2B reached through a tunnel can't take.
const bundle = gzipSync(
  Buffer.from(JSON.stringify({ 'package.json': (await readFile(path.join(dir, 'package.json'))).toString('base64'), 'package-lock.json': lockfile.toString('base64') })),
).toString('base64');
const chunks = bundle.match(/.{1,24000}/g) ?? [];

let template = Template()
  .fromImage('node:24-slim')
  .aptInstall(['git', 'ripgrep', 'ca-certificates', 'curl', 'procps'])
  .runCmd('npm install -g @ast-grep/cli@0.51.0 prettier@3.9.10 && npm cache clean --force', { user: 'root' })
  .runCmd(`mkdir -p ${ROOT}/.studio/state && chown -R user:user /workspace`, { user: 'root' })
  .runCmd(`rm -f ${ROOT}/.studio/bundle.b64`, { user: 'user' });
for (const chunk of chunks) template = template.runCmd(`printf '%s' '${chunk}' >> ${ROOT}/.studio/bundle.b64`, { user: 'user' });
template = template
  .runCmd(
    `cd ${ROOT} && base64 -d ${ROOT}/.studio/bundle.b64 | gunzip | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const [f,b] of Object.entries(JSON.parse(s)))require('fs').writeFileSync(f,Buffer.from(b,'base64'))})" && rm ${ROOT}/.studio/bundle.b64`,
    { user: 'user' },
  )
  // The registry token (15 minutes) exists only for this step and never stays in the template.
  .runCmd(
    `cd ${ROOT} && printf '%s\\n' ${JSON.stringify(Buffer.from(npmrc).toString('base64'))} | base64 -d > .npmrc && npm ci --loglevel=error; code=$?; rm -f .npmrc; exit $code`,
    { user: 'user' },
  )
  .runCmd(`echo ${marker} > ${ROOT}/.studio/state/lockfile.sha && rm -f ${ROOT}/package.json ${ROOT}/package-lock.json`, { user: 'user' })
  .setWorkdir(ROOT);

const started = Date.now();
console.log(`Building the E2B template ${name} for lockfile ${marker.slice(0, 12)}…`);
await Template.build(template, name, { cpuCount: 2, memoryMB: 4096, onBuildLogs: entry => process.stdout.write(`${String(entry?.message ?? entry).trimEnd()}\n`) });
console.log(`Built ${name} in ${Math.round((Date.now() - started) / 1000)} s`);
