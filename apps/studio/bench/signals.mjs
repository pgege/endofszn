import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const days = Number(process.argv.find(arg => arg.startsWith('--days='))?.slice(7) ?? 30);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('SET search_path TO studio');

const since = new Date(Date.now() - days * 86_400_000);
const query = async (text, values) => (await client.query(text, values)).rows;

const restores = await query(
  `SELECT v."designId", d.store, v.number, v.message, v."createdAt" FROM "Version" v JOIN "Design" d ON d.id = v."designId"
   WHERE v.message LIKE 'Restored version %' AND v.author->>'kind' = 'person' AND v."createdAt" > $1 ORDER BY v."createdAt" DESC LIMIT 100`,
  [since],
);
const fixedByPeople = await query(
  `SELECT b."designId", d.store, b.number AS "assistantVersion", p.number AS "personVersion", b.author->>'recipe' AS recipe
   FROM "Version" b JOIN "Version" p ON p."designId" = b."designId" AND p.number = b.number + 1 JOIN "Design" d ON d.id = b."designId"
   WHERE b.author->>'kind' = 'assistant' AND p.author->>'kind' = 'person' AND p.message NOT LIKE 'Restored version %'
     AND p."createdAt" - b."createdAt" < interval '1 hour' AND b."createdAt" > $1 ORDER BY b."createdAt" DESC LIMIT 100`,
  [since],
);
const failedChecks = await query(
  `SELECT v."designId", d.store, v.number, c.summary FROM "Version" v JOIN "Design" d ON d.id = v."designId" JOIN "TreeCheck" c ON c.tree = v.tree AND c.store = d.store
   WHERE c.status = 'failed' AND v.author->>'kind' = 'assistant' AND v."createdAt" > $1 ORDER BY v."createdAt" DESC LIMIT 100`,
  [since],
);
const fixErrors = await query(
  `SELECT v."designId", d.store, v.number, v.message FROM "Version" v JOIN "Design" d ON d.id = v."designId"
   WHERE v.author->>'recipe' = 'fix-storefront-errors' AND v."createdAt" > $1 ORDER BY v."createdAt" DESC LIMIT 100`,
  [since],
);
await client.end();

const report = {
  since: since.toISOString(),
  candidates: [
    ...restores.map(row => ({ reason: 'the person restored an older version', ...row })),
    ...fixedByPeople.map(row => ({ reason: 'the person changed the code right after the assistant', ...row })),
    ...failedChecks.map(row => ({ reason: 'a version by the assistant failed its checks', ...row })),
    ...fixErrors.map(row => ({ reason: 'the person asked the assistant to fix errors', ...row })),
  ],
  counts: { restores: restores.length, fixedByPeople: fixedByPeople.length, failedChecks: failedChecks.length, fixErrors: fixErrors.length },
};
await mkdir(path.join(here, 'results'), { recursive: true });
const out = path.join(here, 'results', `signals-${new Date().toISOString().slice(0, 10)}.json`);
await writeFile(out, JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report.counts)}\n${path.relative(process.cwd(), out)}\n`);
