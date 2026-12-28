#!/usr/bin/env node
// Whether the Admin API is documented well enough to generate the agents' command-line tool (eos): every operation,
// argument and input field described (in our schema text, or for Vendure's in graphql-overlay.yaml), and every
// mutation agents may never use left out of eos. By default it builds the Admin API's schema from the built config
// (dist/vendure-config.js, after `yarn build`), with no database or settings, as CI does; --live reads the running
// commerce instead (COMMERCE_URL, default localhost:3101).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildClientSchema, getIntrospectionQuery, printSchema } from 'graphql';
import { parse as parseYaml } from 'yaml';
import { checkDocs, loadSchema } from '@pgege/kaboo-workspace/manifest';

async function liveSchema() {
  const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
  const response = await fetch(`${base}/admin-api`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: getIntrospectionQuery() }) });
  const { data } = await response.json();
  return printSchema(buildClientSchema(data));
}

async function builtSchema() {
  const require = createRequire(import.meta.url);
  const { getFinalVendureSchema, VENDURE_ADMIN_API_TYPE_PATHS, mergeConfig, defaultConfig } = require('@vendure/core');
  const { GraphQLTypesLoader } = require('@nestjs/graphql');
  const { config } = require('../dist/vendure-config.js');
  return getFinalVendureSchema({ config: mergeConfig(defaultConfig, config), typePaths: VENDURE_ADMIN_API_TYPE_PATHS, typesLoader: new GraphQLTypesLoader(), apiType: 'admin', output: 'sdl' });
}

const overlay = parseYaml(readFileSync(new URL('../graphql-overlay.yaml', import.meta.url), 'utf8'));
const sdl = process.argv.includes('--live') ? await liveSchema() : await builtSchema();
const report = checkDocs(loadSchema(sdl), { overlay });

const limits = readFileSync(new URL('../src/plugins/assistant/mcp/limits.ts', import.meta.url), 'utf8');
const denied = [...limits.match(/DENIED_MUTATIONS = new Set\(\[([\s\S]*?)\]\)/)[1].matchAll(/'([a-zA-Z]+)'/g)].map(match => match[1]);
const missing = denied.filter(name => !(overlay.exclude ?? []).includes(name));

for (const problem of report.problems) console.log(`FAIL  ${problem.where} ${problem.message}`);
for (const name of missing) console.log(`FAIL  ${name} is in DENIED_MUTATIONS but not in graphql-overlay.yaml's exclude list, so eos would offer it`);
console.log(`${report.problems.length + missing.length} problems in ${report.operations} operations, ${report.arguments} arguments and ${report.inputFields} input fields`);
// The config's plugins may hold connections open; the check is done.
process.exit(report.problems.length || missing.length ? 1 : 0);
