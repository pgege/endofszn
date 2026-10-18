#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', '.react-router', 'coverage']);
const SKIP_PATHS = new Set(['.studio/toolchain', '.studio/state', '.studio/cache']);
const SKIP_FILES = new Set(['.DS_Store']);
const MODULE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);
const STYLE_SOURCES = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.md', '.mdx', '.json']);
const MAX_TEXT_BYTES = 1024 * 1024;

const root = process.cwd();
const stateDir = path.join(root, '.studio', 'state');
const args = new Set(process.argv.slice(2));
const timings = {};

function hash(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function treeId(files) {
  const lines = Object.keys(files)
    .sort()
    .map(file => `${file}\0${files[file]}\n`)
    .join('');
  return hash(lines);
}

function isBinary(buffer) {
  const sample = buffer.subarray(0, 8000);
  return sample.includes(0);
}

async function walk(dir, prefix, out) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const relative = `${prefix}${entry.name}`;
      if (!SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(relative)) await walk(path.join(dir, entry.name), `${relative}/`, out);
    } else if (entry.isFile() && !SKIP_FILES.has(entry.name)) {
      out.push(`${prefix}${entry.name}`);
    }
  }
  return out;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function compileModules(paths, sources) {
  if (!paths.length) return {};
  const vite = await import('vite');
  const modules = {};
  for (const file of paths) {
    const source = sources.get(file);
    try {
      const lang = path.extname(file).slice(1).replace('mjs', 'js');
      const oxc = await vite.transformWithOxc(source, file, { lang, jsx: { runtime: 'automatic', importSource: 'react' }, sourcemap: false });
      const runner = await vite.moduleRunnerTransform(oxc.code, null, `/${file}`, source);
      modules[file] = { code: runner.code, deps: runner.deps ?? [], dynamicDeps: runner.dynamicDeps ?? [] };
    } catch (error) {
      modules[file] = { error: { message: error.message, line: error.loc?.line ?? error.line, column: error.loc?.column ?? error.column } };
    }
  }
  return modules;
}

async function buildCss(entry) {
  const entryPath = path.join(root, entry);
  if (!existsSync(entryPath)) return null;
  const [{ compile }, { Scanner }] = await Promise.all([import('@tailwindcss/node'), import('@tailwindcss/oxide')]);
  const css = await readFile(entryPath, 'utf8');
  const compiler = await compile(css, { base: path.dirname(entryPath), onDependency: () => {} });
  const rootSource = compiler.root === 'none' ? [] : compiler.root === null ? [{ base: root, pattern: '**/*', negated: false }] : [{ ...compiler.root, negated: false }];
  const scanner = new Scanner({ sources: [...rootSource, ...compiler.sources] });
  return compiler.build(scanner.scan());
}

async function main() {
  const started = performance.now();
  const manifest = await readJson(path.join(root, '.studio', 'manifest.json'), {});
  const known = await readJson(path.join(stateDir, 'known.json'), { tree: null, files: {} });
  const files = await walk(root, '', []);
  const current = {};
  const contents = new Map();
  const changed = [];
  for (const file of files) {
    const buffer = await readFile(path.join(root, file));
    const digest = hash(buffer);
    current[file] = digest;
    if (known.files[file] !== digest) {
      const binary = isBinary(buffer);
      const entry = { path: file, hash: digest, size: buffer.length };
      if (binary) entry.base64 = buffer.toString('base64');
      else if (buffer.length > MAX_TEXT_BYTES) entry.tooLarge = true;
      else {
        entry.text = buffer.toString('utf8');
        contents.set(file, entry.text);
      }
      changed.push(entry);
    }
  }
  const deleted = Object.keys(known.files).filter(file => !(file in current));
  timings.scanMs = Math.round(performance.now() - started);
  const tree = treeId(current);
  const result = { tree, previousTree: known.tree, changed, deleted, modules: {}, css: null };
  if (changed.length || deleted.length) {
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, 'pending.json'), JSON.stringify({ tree, files: current }));
    if (!args.has('--no-compile')) {
      const compileStarted = performance.now();
      const moduleFiles = changed.filter(entry => entry.text !== undefined && MODULE_EXT.has(path.extname(entry.path))).map(entry => entry.path);
      result.modules = await compileModules(moduleFiles, contents);
      timings.compileMs = Math.round(performance.now() - compileStarted);
      const touchesStyles = [...changed.map(entry => entry.path), ...deleted].some(file => STYLE_SOURCES.has(path.extname(file)));
      if (touchesStyles) {
        const cssStarted = performance.now();
        result.css = await buildCss(manifest.cssEntry ?? 'app/app.css');
        timings.cssMs = Math.round(performance.now() - cssStarted);
      }
    }
  }
  if (args.has('--promote')) {
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, 'known.json'), JSON.stringify({ tree, files: current }));
  }
  timings.totalMs = Math.round(performance.now() - started);
  result.timings = timings;
  process.stdout.write(JSON.stringify(result));
}

main().catch(error => {
  process.stdout.write(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
