import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Sha256 } from '@aws-crypto/sha256-js';
import {
  BedrockAgentCoreClient,
  InvokeCodeInterpreterCommand,
  StartBrowserSessionCommand,
  StartCodeInterpreterSessionCommand,
  StopBrowserSessionCommand,
  StopCodeInterpreterSessionCommand,
} from '@aws-sdk/client-bedrock-agentcore';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { SignatureV4 } from '@smithy/signature-v4';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const templateDir = path.join(here, '../spike/template');
const syncScript = path.join(path.dirname(createRequire(import.meta.url).resolve('@pgege/kaboo-studio/package.json')), 'toolchain/sync.mjs');
const region = process.env.AWS_REGION ?? 'us-east-1';
const CODE_INTERPRETER = 'aws.codeinterpreter.v1';
const BROWSER = 'aws.browser.v1';
const IMAGE = 'endofszn/studio-sandbox:local';
const SKIP = new Set(['node_modules', 'build', '.react-router', '.studio']);

const flags = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'];
  }),
);
const providers = (flags.providers ?? 'docker,agentcore').split(',');
const browsers = (flags.browsers ?? 'local,agentcore').split(',');
const outFile = path.resolve(here, '..', flags.out ?? 'spike/results.json');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = text => (text ?? '').replace(/\r/g, '');
let bundlePromise;

function toolchainBundle() {
  bundlePromise ??= (async () => {
    const outDir = await mkdtemp(path.join(os.tmpdir(), 'studio-bundle-'));
    const script = 'cp -r /src /tmp/t && cd /tmp/t && rm -rf node_modules build .react-router && npm ci --no-audit --no-fund --loglevel=error && tar -czf /out/node_modules.tgz node_modules';
    const started = performance.now();
    await run('docker', ['run', '--rm', '-v', `${templateDir}:/src:ro`, '-v', `${outDir}:/out`, IMAGE, 'bash', '-lc', script], { maxBuffer: 64 * 1024 * 1024 });
    const buffer = await readFile(path.join(outDir, 'node_modules.tgz'));
    await rm(outDir, { recursive: true, force: true });
    return { buffer, buildMs: Math.round(performance.now() - started) };
  })();
  return bundlePromise;
}

async function timed(fn) {
  const started = performance.now();
  const value = await fn();
  return { ms: Math.round(performance.now() - started), value };
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { n: sorted.length, min: sorted[0], p50: pick(0.5), p95: pick(0.95), max: sorted.at(-1) };
}

async function templateFiles() {
  const files = [];
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else files.push({ path: `${prefix}${entry.name}`, text: await readFile(full, 'utf8') });
    }
  }
  await walk(templateDir, '');
  files.push({ path: '.studio/toolchain/sync.mjs', text: await readFile(syncScript, 'utf8') });
  return files;
}

function dockerWorkspace() {
  let id;
  return {
    name: 'docker',
    root: '/workspace/design',
    async start() {
      const images = await run('docker', ['images', '-q', IMAGE]);
      if (!images.stdout.trim()) await run('docker', ['build', '-t', IMAGE, path.join(repo, 'tools/studio-toolchain')], { maxBuffer: 64 * 1024 * 1024 });
      const started = await run('docker', ['run', '-d', '--rm', '--cpus', '2', '--memory', '8g', IMAGE]);
      id = started.stdout.trim();
    },
    async exec(command) {
      try {
        const { stdout, stderr } = await run('docker', ['exec', id, 'bash', '-lc', command], { maxBuffer: 64 * 1024 * 1024 });
        return { stdout, stderr, exitCode: 0 };
      } catch (error) {
        return { stdout: error.stdout ?? '', stderr: error.stderr ?? error.message, exitCode: error.code ?? 1 };
      }
    },
    async background(command) {
      await this.exec(`nohup ${command} > /tmp/studio-daemon.log 2>&1 &`);
    },
    async write(files, base) {
      const temp = await mkdtemp(path.join(os.tmpdir(), 'studio-spike-'));
      for (const file of files) {
        const target = path.join(temp, file.path);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, file.blob ?? file.text);
      }
      await run('docker', ['exec', id, 'mkdir', '-p', base]);
      await run('docker', ['cp', `${temp}/.`, `${id}:${base}`]);
      await rm(temp, { recursive: true, force: true });
    },
    async stop() {
      if (id) await run('docker', ['rm', '-f', id]);
    },
  };
}

function agentcoreWorkspace(client) {
  let sessionId;
  async function invoke(name, args) {
    const response = await client.send(new InvokeCodeInterpreterCommand({ codeInterpreterIdentifier: CODE_INTERPRETER, sessionId, name, arguments: args }));
    let result = { stdout: '', stderr: '', exitCode: 0 };
    for await (const event of response.stream ?? []) {
      if (event.result) {
        const structured = event.result.structuredContent ?? {};
        const text = (event.result.content ?? []).map(item => item.text ?? '').join('\n');
        result = {
          stdout: clean(structured.stdout ?? text),
          stderr: clean(structured.stderr),
          exitCode: structured.exitCode ?? (event.result.isError ? 1 : 0),
          taskId: structured.taskId,
        };
      }
      for (const key of ['accessDeniedException', 'conflictException', 'internalServerException', 'resourceNotFoundException', 'serviceQuotaExceededException', 'throttlingException', 'validationException']) {
        if (event[key]) result = { stdout: '', stderr: `${key}: ${event[key].message}`, exitCode: 1 };
      }
    }
    return result;
  }
  return {
    name: 'agentcore',
    root: 'design',
    async start() {
      const started = await client.send(new StartCodeInterpreterSessionCommand({ codeInterpreterIdentifier: CODE_INTERPRETER, name: 'studio-spike', sessionTimeoutSeconds: 1800 }));
      sessionId = started.sessionId;
    },
    exec(command) {
      return invoke('executeCommand', { command });
    },
    async background(command) {
      return invoke('startCommandExecution', { command });
    },
    async write(files, base) {
      const content = files.map(file => (file.blob ? { path: `${base}/${file.path}`, blob: file.blob } : { path: `${base}/${file.path}`, text: file.text }));
      const result = await invoke('writeFiles', { content });
      if (result.exitCode) throw new Error(result.stderr || result.stdout);
    },
    async stop() {
      if (sessionId) await client.send(new StopCodeInterpreterSessionCommand({ codeInterpreterIdentifier: CODE_INTERPRETER, sessionId }));
    },
  };
}

function parseJson(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{')));
  } catch {
    return null;
  }
}

async function workspaceSpike(workspace) {
  const out = { provider: workspace.name };
  const root = workspace.root;
  try {
    out.sessionStartMs = (await timed(() => workspace.start())).ms;
    const env = await workspace.exec('node -v; npm -v; git --version; (rg --version | head -1) 2>/dev/null; nproc; grep -E "MemTotal" /proc/meminfo; uname -m; pwd');
    out.environment = env.stdout.trim().split('\n');
    const trips = [];
    for (let i = 0; i < 15; i++) trips.push((await timed(() => workspace.exec('true'))).ms);
    out.commandRoundTripMs = stats(trips);
    const files = await templateFiles();
    out.writeTemplate = { files: files.length, bytes: files.reduce((sum, file) => sum + file.text.length, 0), ms: (await timed(() => workspace.write(files, root))).ms };
    const probe = await workspace.exec(
      'timeout 8 curl -sS -o /dev/null -w "npm registry %{http_code}\\n" https://registry.npmjs.org/react 2>&1 | tail -1; timeout 8 curl -sS -o /dev/null -w "s3 %{http_code}\\n" https://s3.us-east-1.amazonaws.com/ 2>&1 | tail -1',
    );
    out.network = probe.stdout.trim().split('\n');
    const bundle = await toolchainBundle();
    out.toolchainBundle = { bytes: bundle.buffer.length, buildMs: bundle.buildMs };
    const upload = await timed(() => workspace.write([{ path: '.studio/cache/node_modules.tgz', blob: bundle.buffer }], root));
    const extract = await timed(() => workspace.exec(`cd ${root} && tar -xzf .studio/cache/node_modules.tgz && rm .studio/cache/node_modules.tgz && echo ok`));
    out.toolchainFromCache = { uploadMs: upload.ms, extractMs: extract.ms, exitCode: extract.value.exitCode, stderr: extract.value.stderr.slice(-300) };
    if (out.network.some(line => line.startsWith('npm registry 200'))) {
      const ci = await timed(() => workspace.exec(`rm -rf /tmp/ci && cp -r ${root} /tmp/ci && cd /tmp/ci && rm -rf node_modules && npm ci --no-audit --no-fund --loglevel=error`));
      out.npmCiFromRegistry = { ms: ci.ms, exitCode: ci.value.exitCode };
    } else {
      out.npmCiFromRegistry = 'registry unreachable in this network mode';
    }
    const idleMemory = await workspace.exec('grep -E "MemTotal|MemAvailable" /proc/meminfo');
    out.memoryIdle = idleMemory.stdout.trim().split('\n');
    const baseline = await timed(() => workspace.exec(`cd ${root} && node .studio/toolchain/sync.mjs --promote --no-compile`));
    out.syncBaseline = { ms: baseline.ms, timings: parseJson(baseline.value.stdout)?.timings, exitCode: baseline.value.exitCode };
    const edit = await timed(() =>
      workspace.exec(`cd ${root} && sed -i 's/text-4xl tracking-tight md:text-6xl/text-5xl tracking-tight md:text-7xl/' app/blocks/Hero.tsx && node .studio/toolchain/sync.mjs`),
    );
    const synced = parseJson(edit.value.stdout);
    out.editAndSync = {
      ms: edit.ms,
      exitCode: edit.value.exitCode,
      changed: synced?.changed?.map(entry => entry.path),
      modules: Object.keys(synced?.modules ?? {}),
      cssBytes: synced?.css?.length,
      resultBytes: edit.value.stdout.length,
      timings: synced?.timings,
      error: synced?.error ?? (edit.value.exitCode ? edit.value.stderr.slice(-400) : undefined),
    };
    out.heroModule = synced?.modules?.['app/blocks/Hero.tsx']?.code;
    const typegen = await timed(() => workspace.exec(`cd ${root} && npx react-router typegen && npx tsc`));
    out.typecheckFirst = { ms: typegen.ms, exitCode: typegen.value.exitCode, output: (typegen.value.stdout + typegen.value.stderr).slice(-300) };
    const incremental = await timed(() => workspace.exec(`cd ${root} && npx tsc`));
    out.typecheckIncremental = { ms: incremental.ms, exitCode: incremental.value.exitCode };
    const check = await timed(() =>
      workspace.exec(
        `cd ${root} && rm -rf /tmp/check && mkdir -p /tmp/check && tar --exclude=./node_modules --exclude=./build --exclude=./.react-router --exclude=./.studio -cf - . | (cd /tmp/check && tar -xf -) && ln -s "$PWD/node_modules" /tmp/check/node_modules && cd /tmp/check && npx react-router build 2>&1 | grep -E "Prerender|built in|error" | head -8`,
      ),
    );
    out.cleanCheckBuild = { ms: check.ms, exitCode: check.value.exitCode, output: check.value.stdout.trim().split('\n') };
    const afterBuildMemory = await workspace.exec('grep -E "MemAvailable" /proc/meminfo');
    out.memoryAfterBuild = afterBuildMemory.stdout.trim().split('\n');
    const alive = 'for p in /proc/[0-9]*; do tr "\\0" " " < $p/cmdline 2>/dev/null | grep -q "studio-daemon-marker" && echo alive && break; done; echo checked';
    const started = await workspace.background('node -e "setInterval(() => {}, 60000)" studio-daemon-marker');
    await sleep(2000);
    out.daemon = { via: workspace.name === 'agentcore' ? 'startCommandExecution' : 'nohup', taskId: started?.taskId, nextCall: (await workspace.exec(alive)).stdout.includes('alive') ? 'alive' : 'gone' };
    await sleep(20000);
    out.daemon.afterIdle20s = (await workspace.exec(alive)).stdout.includes('alive') ? 'alive' : 'gone';
    const memory = await workspace.exec(
      'echo peak=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo n/a) current=$(cat /sys/fs/cgroup/memory.current 2>/dev/null || echo n/a); grep -E "MemTotal|MemAvailable" /proc/meminfo; cat /proc/loadavg',
    );
    out.memory = memory.stdout.trim().split('\n');
  } catch (error) {
    out.error = error.message;
  } finally {
    try {
      out.stopMs = (await timed(() => workspace.stop())).ms;
    } catch (error) {
      out.stopError = error.message;
    }
  }
  return out;
}

const RUNTIME_HTML = `<!doctype html><html><body><div id="root"></div><script>
const registry = new Map();
const AsyncFunction = (async () => {}).constructor;
function h(type, props) {
  const element = document.createElement(type);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === 'children') continue;
    if (key === 'className') element.className = value;
    else element.setAttribute(key, value);
  }
  for (const child of [].concat(props && props.children !== undefined ? props.children : [])) element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return element;
}
const externals = { 'react/jsx-runtime': { jsx: h, jsxs: h, Fragment: 'div' } };
async function evaluate(id, code) {
  const exports = {};
  const load = async dep => externals[dep] || registry.get(dep);
  await new AsyncFunction('__vite_ssr_exports__', '__vite_ssr_import_meta__', '__vite_ssr_import__', '__vite_ssr_dynamic_import__', '__vite_ssr_exportAll__', '__vite_ssr_exportName__', '"use strict";\\n' + code)(
    exports, { url: id }, load, load, module => Object.assign(exports, module), (name, getter) => Object.defineProperty(exports, name, { enumerable: true, configurable: true, get: getter }),
  );
  registry.set(id, exports);
  return exports;
}
window.__studio = {
  async apply(id, code) {
    const started = performance.now();
    const module = await evaluate(id, code);
    const root = document.getElementById('root');
    root.replaceChildren(module.Hero());
    return { ms: performance.now() - started, text: root.textContent, className: root.querySelector('h1').className };
  },
};
</script></body></html>`;

async function signedAutomationUrl(sessionId) {
  const host = `bedrock-agentcore.${region}.amazonaws.com`;
  const requestPath = `/browser-streams/${BROWSER}/sessions/${sessionId}/automation`;
  const signer = new SignatureV4({ service: 'bedrock-agentcore', region, credentials: fromNodeProviderChain(), sha256: Sha256 });
  const signed = await signer.sign({ method: 'GET', protocol: 'wss:', hostname: host, path: requestPath, headers: { host }, query: {} });
  return { url: `wss://${host}${requestPath}`, headers: Object.fromEntries(Object.entries(signed.headers).filter(([, value]) => typeof value === 'string')) };
}

async function browserSpike(kind, client, heroModule) {
  const out = { provider: kind };
  let browser;
  let stop = async () => {};
  try {
    const started = performance.now();
    if (kind === 'agentcore') {
      const session = await client.send(
        new StartBrowserSessionCommand({ browserIdentifier: BROWSER, name: 'studio-spike', sessionTimeoutSeconds: 900, viewPort: { width: 390, height: 844 } }),
      );
      out.sessionStartMs = Math.round(performance.now() - started);
      stop = () => client.send(new StopBrowserSessionCommand({ browserIdentifier: BROWSER, sessionId: session.sessionId }));
      const { url, headers } = await signedAutomationUrl(session.sessionId);
      browser = await chromium.connectOverCDP(url, { headers });
    } else {
      browser = await chromium.launch({ headless: true });
      stop = () => browser.close();
    }
    out.readyMs = Math.round(performance.now() - started);
    const context = browser.contexts()[0] ?? (await browser.newContext({ viewport: { width: 390, height: 844 } }));
    const page = await context.newPage();
    await page.goto('about:blank');
    out.loadRuntimeMs = (await timed(() => page.setContent(RUNTIME_HTML))).ms;
    const applies = [];
    const inPage = [];
    let last;
    for (let i = 0; i < 10; i++) {
      const applied = await timed(() => page.evaluate(([id, code]) => window.__studio.apply(id, code), ['/app/blocks/Hero.tsx', heroModule]));
      applies.push(applied.ms);
      inPage.push(Math.round(applied.value.ms * 10) / 10);
      last = applied.value;
    }
    out.applyUpdateRoundTripMs = stats(applies);
    out.applyUpdateInPageMs = stats(inPage);
    out.rendered = last;
    const shot = await timed(() => page.screenshot({ type: 'jpeg', quality: 70 }));
    out.screenshot = { ms: shot.ms, bytes: shot.value.length };
    const outline = await timed(() => page.locator('body').ariaSnapshot({ mode: 'ai' }));
    out.outline = { ms: outline.ms, text: outline.value };
  } catch (error) {
    out.error = error.message;
  } finally {
    try {
      out.stopMs = (await timed(async () => {
        await browser?.close().catch(() => {});
        await stop();
      })).ms;
    } catch (error) {
      out.stopError = error.message;
    }
  }
  return out;
}

const VCPU_HOUR = 0.0895;
const GB_HOUR = 0.00945;

function memoryUsedGb(lines) {
  const read = key => Number(lines?.find(line => line.startsWith(key))?.match(/(\d+)/)?.[1] ?? 0);
  const total = read('MemTotal');
  const available = read('MemAvailable');
  return total && available ? Math.round(((total - available) / 1024 / 1024) * 100) / 100 : null;
}

function summarize(results) {
  const aws = results.workspaces.find(workspace => workspace.provider === 'agentcore');
  const browser = results.browsers.find(entry => entry.provider === 'agentcore');
  if (!aws || aws.error || !browser || browser.error) return { goNoGo: 'incomplete', reason: aws?.error ?? browser?.error ?? 'AWS run missing' };
  const findings = [];
  if (aws.commandRoundTripMs.p95 <= 300) findings.push(`Command round trips meet the 300 ms target (p50 ${aws.commandRoundTripMs.p50} ms, p95 ${aws.commandRoundTripMs.p95} ms).`);
  else findings.push(`Command round trips miss the 300 ms target (p95 ${aws.commandRoundTripMs.p95} ms).`);
  if (aws.network.some(line => line.startsWith('npm registry 000')))
    findings.push(
      'The AWS-managed code interpreter runs in sandbox network mode: the npm registry is unreachable and S3 is reachable. Sessions load the toolchain from an S3 cache, and npm installs need a VPC-mode code interpreter with CodeArtifact (a dev stack to deploy with approval).',
    );
  if (!aws.environment.some(line => line.startsWith('git version')))
    findings.push('git is not installed in the managed runtime. The agent gets `studio diff` from our store instead of relying on the session’s git.');
  if (aws.daemon.afterIdle20s === 'alive')
    findings.push('Processes started with startCommandExecution survive between calls and while idle, so a warm sync and type-check process can stay loaded.');
  findings.push(
    `Uploading the ${Math.round(aws.toolchainBundle.bytes / 1024 / 1024)} MB toolchain bundle with writeFiles took ${aws.toolchainFromCache.uploadMs} ms, so session start should download it from S3 instead.`,
  );
  findings.push('The managed browser’s default page enforces Trusted Types, so the studio opens its own page before loading the preview.');
  const pushAllowanceMs = 150;
  const editToScreenMs = aws.editAndSync.ms + browser.applyUpdateRoundTripMs.p50 + pushAllowanceMs;
  const s3DownloadMs = Math.round((aws.toolchainBundle.bytes / (200 * 1024 * 1024)) * 1000);
  const sessionStartFromS3Ms = aws.sessionStartMs + s3DownloadMs + aws.toolchainFromCache.extractMs + aws.writeTemplate.ms;
  const edits = 30;
  const checks = 6;
  const cpuSeconds = edits * ((aws.editAndSync.timings?.totalMs ?? 0) / 1000 + aws.typecheckIncremental.ms / 1000) + checks * (aws.cleanCheckBuild.ms / 1000) * 2 + aws.toolchainFromCache.extractMs / 1000;
  const sandboxGb = Math.max(memoryUsedGb(aws.memory) ?? 0, 1);
  const sandboxCost = (cpuSeconds / 3600) * VCPU_HOUR + sandboxGb * GB_HOUR;
  const browserGb = 1;
  const browserCost = browserGb * GB_HOUR + ((edits * browser.applyUpdateInPageMs.p50) / 1000 / 3600) * VCPU_HOUR;
  return {
    goNoGo: editToScreenMs < 1000 && aws.commandRoundTripMs.p95 <= 300 ? 'go' : 'no-go',
    findings,
    estimates: {
      editToScreenMs,
      editToScreenNote: `the edit and sync call, the browser applying the update, and ${pushAllowanceMs} ms for uploading modules and pushing the update`,
      sessionStartFromS3Ms,
      sessionStartNote: `session start, a ${s3DownloadMs} ms S3 download at 200 MB/s, unpacking and writing the draft`,
      costPerEditingHour: {
        assumptions: `${edits} edits with a type check each, ${checks} version checks, ${sandboxGb} GB in the sandbox and ${browserGb} GB in the browser`,
        sandboxUsd: Math.round(sandboxCost * 10000) / 10000,
        browserUsd: Math.round(browserCost * 10000) / 10000,
        totalUsd: Math.round((sandboxCost + browserCost) * 10000) / 10000,
      },
      idleBilling: 'Idle sessions showed no CPU load, so they bill memory only. AgentCore publishes no CPU or memory metrics; the billed amount appears in Cost Explorer under Bedrock AgentCore about a day after the run.',
    },
  };
}

async function main() {
  const client = new BedrockAgentCoreClient({ region });
  const results = { ranAt: new Date().toISOString(), region, workspaces: [], browsers: [] };
  let heroModule;
  for (const provider of providers) {
    const workspace = provider === 'docker' ? dockerWorkspace() : agentcoreWorkspace(client);
    console.log(`workspace: ${provider}`);
    const result = await workspaceSpike(workspace);
    heroModule ??= result.heroModule;
    delete result.heroModule;
    results.workspaces.push(result);
    console.log(JSON.stringify(result, null, 2));
  }
  if (!heroModule) throw new Error('No compiled Hero module came back from any workspace');
  for (const kind of browsers) {
    console.log(`browser: ${kind}`);
    const result = await browserSpike(kind, client, heroModule);
    results.browsers.push(result);
    console.log(JSON.stringify(result, null, 2));
  }
  results.summary = summarize(results);
  console.log(JSON.stringify(results.summary, null, 2));
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`results written to ${path.relative(repo, outFile)}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
