#!/usr/bin/env node
// Releases the storefront kit to the registry (Verdaccio locally, CodeArtifact on AWS) and records the template's
// release, refusing a templateVersion already released with other files.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { templateFiles } from './template-files.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [key, ...value] = arg.replace(/^--/, '').split('=');
    return [key, value.length ? value.join('=') : 'true'];
  }),
);
const kitDir = path.join(repo, 'libs/storefront-kit');
const templateDir = path.join(repo, options.template ?? 'templates/storefront');
const registry = options.registry ?? 'http://localhost:4873';
const s3 = options.s3?.replace(/\/$/, '');
const storageDir = path.resolve(repo, options.storage ?? 'apps/workspace/.data/storefront/releases');
const local = registry.includes('localhost') || registry.includes('127.0.0.1');
const sha = buffer => createHash('sha256').update(buffer).digest('hex');
const log = message => process.stderr.write(`${message}\n`);

async function exists(key) {
  if (!s3) return existsSync(path.join(storageDir, key));
  return run('aws', ['s3', 'ls', `${s3}/${key}`]).then(
    () => true,
    () => false,
  );
}

async function get(key) {
  if (!s3) return existsSync(path.join(storageDir, key)) ? readFile(path.join(storageDir, key)) : null;
  const temp = path.join(os.tmpdir(), `release-${Date.now()}`);
  try {
    await run('aws', ['s3', 'cp', `${s3}/${key}`, temp, '--only-show-errors']);
    return await readFile(temp);
  } catch {
    return null;
  } finally {
    await rm(temp, { force: true });
  }
}

async function put(key, file) {
  if (s3) {
    await run('aws', ['s3', 'cp', file, `${s3}/${key}`, '--only-show-errors']);
    return `${s3}/${key}`;
  }
  const target = path.join(storageDir, key);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, await readFile(file));
  return path.relative(repo, target);
}

async function publishKit() {
  const pkg = JSON.parse(await readFile(path.join(kitDir, 'package.json'), 'utf8'));
  const auth = local ? [`--//${new URL(registry).host}/:_authToken=local`] : [];
  const published = await run('npm', ['view', `${pkg.name}@${pkg.version}`, 'version', `--registry=${registry}`, ...auth]).then(
    ({ stdout }) => stdout.trim() === pkg.version,
    () => false,
  );
  if (published && !(local && options.republish)) {
    log(`${pkg.name}@${pkg.version} is already published; versions never change`);
    return { version: pkg.version, published: false };
  }
  await run('yarn', ['workspace', pkg.name, 'build'], { cwd: repo });
  if (published) await run('npm', ['unpublish', `${pkg.name}@${pkg.version}`, '--force', `--registry=${registry}`, ...auth], { cwd: kitDir });
  await run('npm', ['publish', `--registry=${registry}`, ...auth], { cwd: kitDir });
  return { version: pkg.version, published: true };
}

async function packTemplate() {
  const files = await templateFiles(templateDir);
  const manifest = JSON.parse(files.get('.studio/manifest.json').toString('utf8'));
  const pkg = JSON.parse(files.get('package.json').toString('utf8'));
  const version = manifest.templateVersion;
  const kitVersion = pkg.dependencies['@endofszn/storefront-kit'];
  const key = `templates/${manifest.template}-${version}.tar.gz`;
  const work = await mkdtemp(path.join(os.tmpdir(), 'template-release-'));
  try {
    const listing = [...files.keys()].sort();
    for (const file of listing) {
      await mkdir(path.dirname(path.join(work, 'files', file)), { recursive: true });
      await writeFile(path.join(work, 'files', file), files.get(file));
    }
    const digest = sha(listing.map(file => `${file}\0${sha(files.get(file))}\n`).join(''));
    const previous = await get(`templates/${manifest.template}-${version}.json`);
    if (previous && JSON.parse(previous.toString('utf8')).digest !== digest && !(local && options.republish)) {
      throw new Error(`Template ${version} was already released with different files: bump templateVersion in .studio/manifest.json`);
    }
    await run('tar', ['-czf', path.join(work, 'template.tar.gz'), '-C', path.join(work, 'files'), ...listing]);
    const release = { template: manifest.template, version, kitVersion, lockfileHash: sha(files.get('package-lock.json')), publishedAt: new Date().toISOString() };
    await writeFile(path.join(work, 'release.json'), JSON.stringify({ ...release, digest }));
    await writeFile(path.join(work, 'latest.json'), JSON.stringify(release));
    const tarball = await put(key, path.join(work, 'template.tar.gz'));
    await put(`templates/${manifest.template}-${version}.json`, path.join(work, 'release.json'));
    await put(`templates/${manifest.template}-latest.json`, path.join(work, 'latest.json'));
    return { ...release, tarball };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const kit = options['skip-kit'] ? null : await publishKit();
const template = await packTemplate();
process.stdout.write(`${JSON.stringify({ kit, template }, null, 2)}\n`);
