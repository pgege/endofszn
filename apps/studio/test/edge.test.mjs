import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const studio = path.dirname(createRequire(import.meta.url).resolve('@pgege/kaboo-studio/package.json'));

test('the CloudFront function in edge.yaml is the router kaboo-studio runs on the local edge', async () => {
  const source = await readFile(path.join(studio, 'edge/router.js'), 'utf8');
  const yaml = await readFile(path.join(here, '../../../infrastructure/cloudformation/edge.yaml'), 'utf8');
  const lines = yaml.split('\n');
  const start = lines.findIndex(line => line.trim() === 'StorefrontRouterFunction:');
  assert.ok(start > 0, 'edge.yaml has StorefrontRouterFunction');
  const code = lines.findIndex((line, index) => index > start && line.trim() === 'FunctionCode: |');
  const body = [];
  for (const line of lines.slice(code + 1)) {
    if (line.trim() && !line.startsWith('        ')) break;
    body.push(line.slice(8));
  }
  assert.equal(body.join('\n').trimEnd(), source.trimEnd());
});
