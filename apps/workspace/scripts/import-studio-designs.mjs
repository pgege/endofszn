#!/usr/bin/env node
// One-time move of every store's storefront designs from the studio (kaboo-studio) into git, before the studio is
// deleted (the store computer plan, phase 5). For each active design, its latest version becomes v1 of a new design
// repository (no history is carried over); the store's live design becomes the live pointer as it is (the edge keeps
// serving the deployment already live, so nothing is rebuilt). Run with the studio, Postgres and the env of the
// workspace service (DATABASE_URL, WORKSPACE_GIT_ROOT, COMMERCE_INTERNAL_KEY, the old studio at STUDIO_URL). Safe to run again: designs
// already imported (recorded in <git root>/imported-from-studio.json) are skipped.
import { Artifacts, SqlArtifactStore } from '@pgege/kaboo-workspace/artifacts';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';

/** The old studio's internal GraphQL, as a platform caller in one store (the studio app itself is deleted). */
function studioGraph({ base = process.env.STUDIO_URL ?? 'http://localhost:3105', key = process.env.COMMERCE_INTERNAL_KEY ?? '' } = {}) {
  return async function graph(query, variables = {}, { store, actor } = {}) {
    const response = await fetch(`${base}/internal/studio/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-key': key,
        ...(store ? { 'x-studio-store': store } : {}),
        ...(actor ? { 'x-studio-principal': Buffer.from(JSON.stringify(actor)).toString('base64url') } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(`The studio answered ${response.status}: ${JSON.stringify(body).slice(0, 300)}`);
    if (body.errors?.length) throw new Error(body.errors[0].message);
    return body.data;
  };
}

const root = resolve(process.env.WORKSPACE_GIT_ROOT ?? '.data/git');
const pool = new pg.Pool({ connectionString: process.env.WORKSPACE_DATABASE_URL ?? process.env.DATABASE_URL });
const query = (text, values) => pool.query(text, values).then(result => result.rows);
const commerceDb = process.env.COMMERCE_DATABASE_URL ? new pg.Pool({ connectionString: process.env.COMMERCE_DATABASE_URL }) : null;
const store = new SqlArtifactStore(query);
await store.migrate();
const artifacts = new Artifacts({ store, root });
const graph = studioGraph();
const platform = { kind: 'platform', name: 'Import' };
const ledgerPath = join(root, 'imported-from-studio.json');
const ledger = JSON.parse(await readFile(ledgerPath, 'utf8').catch(() => '{}'));

const stores = process.argv.slice(2).length
  ? process.argv.slice(2)
  : commerceDb
    ? (await commerceDb.query("select code from channel where code <> '__default_channel__'")).rows.map(row => row.code)
    : (() => {
        throw new Error('Name the stores to import, or set COMMERCE_DATABASE_URL to import them all');
      })();

let imported = 0;
for (const code of stores) {
  const { studioDesigns } = await graph('{ studioDesigns { id name status headVersion } }', {}, { store: code, actor: platform });
  const { studioRouting } = await graph('{ studioRouting { live { design version } } }', {}, { store: code, actor: platform });
  for (const design of studioDesigns.filter(item => item.status === 'active' && item.headVersion)) {
    if (ledger[design.id]) continue;
    const { studioDesignFiles } = await graph('query($d: String!, $v: Int) { studioDesignFiles(design: $d, version: $v) { files { path } } }', { d: design.id, v: design.headVersion }, { store: code, actor: platform });
    const files = {};
    for (const { path } of studioDesignFiles.files) {
      const { studioDesignFile } = await graph('query($d: String!, $p: String!, $v: Int) { studioDesignFile(design: $d, path: $p, version: $v) { text base64 } }', { d: design.id, p: path, v: design.headVersion }, { store: code, actor: platform });
      if (path.startsWith('.studio/')) continue;
      files[path] = studioDesignFile.text ?? Buffer.from(studioDesignFile.base64 ?? '', 'base64');
    }
    const created = await artifacts.create(code, design.name, files, 'Import from the studio');
    const live = studioRouting.live?.design === design.id;
    if (live) {
      const [v1] = await artifacts.versions(created.id);
      await store.setLive({ owner: code, artifactId: created.id, version: 1, commit: v1.commit, setBy: 'Import from the studio', overrides: [], setAt: new Date() });
    }
    ledger[design.id] = { store: code, design: created.id, fromVersion: design.headVersion, live };
    await writeFile(ledgerPath, JSON.stringify(ledger, null, 2));
    imported++;
    console.log(`${code}: ${design.name} (studio v${design.headVersion}) → ${created.id}${live ? ', live' : ''}`);
  }
}
console.log(`Imported ${imported} design${imported === 1 ? '' : 's'}`);
await pool.end();
await commerceDb?.end();
