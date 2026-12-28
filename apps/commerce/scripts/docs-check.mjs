#!/usr/bin/env node
// Whether the Admin API is documented well enough to generate the agents' command-line tool (eos): every operation,
// argument and input field described (in our schema text, or for Vendure's in graphql-overlay.yaml), and every
// mutation agents may never use left out of eos. Reads the running commerce (COMMERCE_URL, default localhost:3101).
import { readFileSync } from 'node:fs';
import { buildClientSchema, getIntrospectionQuery, printSchema } from 'graphql';
import { parse as parseYaml } from 'yaml';
import { checkDocs, loadSchema } from '@pgege/kaboo-workspace/manifest';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const overlay = parseYaml(readFileSync(new URL('../graphql-overlay.yaml', import.meta.url), 'utf8'));
const response = await fetch(`${base}/admin-api`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: getIntrospectionQuery() }) });
const { data } = await response.json();
const report = checkDocs(loadSchema(printSchema(buildClientSchema(data))), { overlay });

const limits = readFileSync(new URL('../src/plugins/assistant/mcp/limits.ts', import.meta.url), 'utf8');
const denied = [...limits.match(/DENIED_MUTATIONS = new Set\(\[([\s\S]*?)\]\)/)[1].matchAll(/'([a-zA-Z]+)'/g)].map(match => match[1]);
const missing = denied.filter(name => !(overlay.exclude ?? []).includes(name));

for (const problem of report.problems) console.log(`FAIL  ${problem.where} ${problem.message}`);
for (const name of missing) console.log(`FAIL  ${name} is in DENIED_MUTATIONS but not in graphql-overlay.yaml's exclude list, so eos would offer it`);
console.log(`${report.problems.length + missing.length} problems in ${report.operations} operations, ${report.arguments} arguments and ${report.inputFields} input fields`);
process.exitCode = report.problems.length || missing.length ? 1 : 0;
