#!/usr/bin/env node
// Builds the agents' computer as an E2B template from tools/workspace-computer/Dockerfile (the same image Docker runs
// locally). Reads E2B_API_URL / E2B_API_KEY (and E2B_DOMAIN) from the environment; WORKSPACE_E2B_TEMPLATE names it
// (default endofszn-computer). Run through `yarn aws:sandbox <env> computer-template`, which opens the tunnel.
import { Template } from 'e2b';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const name = process.env.WORKSPACE_E2B_TEMPLATE ?? 'endofszn-computer';
// The Dockerfile goes in as text: it has no COPY, so nothing needs the template file upload (which a self-hosted E2B
// reached through a tunnel can't take).
const dockerfile = await readFile(fileURLToPath(new URL('../../../tools/workspace-computer/Dockerfile', import.meta.url)), 'utf8');
const started = Date.now();
console.log(`Building the E2B template ${name}…`);
await Template.build(Template().fromDockerfile(dockerfile), name, {
  cpuCount: 2,
  memoryMB: 2048,
  onBuildLogs: entry => process.stdout.write(`${String(entry?.message ?? entry).trimEnd()}\n`),
});
console.log(`Built ${name} in ${Math.round((Date.now() - started) / 1000)} s`);
