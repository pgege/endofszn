// Checks the eos commands a merchant skill tells the agent to run against the generated command list (the manifest
// the agents' computers have): every command exists, and every flag is one of its arguments or the tool's own.
// Merchant skills show commands, never raw GraphQL, so a ```graphql block or `eos api` is a problem too.
//
//   node scripts/eos-commands.mjs <manifest.json> [skill folder ...]     (offline, against a saved manifest)
// verify-skills.mjs uses checkSkill with the manifest the workspace service builds.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Flags every command takes (the runner's own). */
const OWN = new Set(['json', 'jsonl', 'all', 'limit', 'fields', 'out', 'from', 'q', 'quiet', 'help']);
/** Shortcuts for list commands that take an `options` input. */
const LIST = new Set(['take', 'skip', 'sort', 'filter']);
/** The tool's own words, not commands. */
const BUILT_IN = new Set(['search', 'help', 'version']);

/** The words of a command line, quotes kept together (enough for skills; not a full shell). */
function words(line) {
  const out = [];
  const pattern = /'[^']*'|"(?:[^"\\]|\\.)*"|\S+/g;
  for (const match of line.matchAll(pattern)) {
    if (match[0].startsWith('#')) break; // a shell comment
    out.push(match[0]);
  }
  return out;
}

/** Every eos invocation in a skill's text: inside `code spans` and fenced blocks, split at pipes and separators. */
export function invocations(text) {
  const code = [...text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map(match => match[1]);
  const spans = [...text.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map(match => match[1]);
  const found = [];
  for (const chunk of [...code, ...spans]) {
    for (const line of chunk.replace(/\\\n/g, ' ').split('\n')) {
      for (const part of line.split(/\s*(?:\|\||&&|\||;|\$\()\s*/)) {
        const at = part.search(/(^|[\s(])eos\s/);
        if (at === -1) continue;
        const command = part.slice(part.indexOf('eos', at)).trim();
        if (command.startsWith('eos ')) found.push(command);
      }
    }
  }
  return found;
}

/** Problems with one invocation, or none. */
export function checkInvocation(line, manifest) {
  const all = words(line).slice(1);
  const path = [];
  for (const word of all) {
    if (word.startsWith('-')) break;
    path.push(word);
  }
  if (!path.length || BUILT_IN.has(path[0])) return [];
  if (path[0] === 'api') return [`\`${line}\`: no raw GraphQL; use the command for the operation`];
  // Placeholders (<group>, $id) stand for words the skill explains.
  if (path.some(word => /[<>$…]|\.\.\./.test(word))) return [];
  const command = manifest.commands
    .filter(candidate => candidate.path.every((word, index) => path[index] === word))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (!command) {
    const group = manifest.commands.some(candidate => candidate.group === path[0] || candidate.path[0] === path[0]);
    return path.length === 1 && group ? [] : [`\`eos ${path.join(' ')}\`: no such command`];
  }
  const extra = path.slice(command.path.length).filter(word => !/^['"]/.test(word));
  const problems = extra.length ? [`\`eos ${path.join(' ')}\`: "${extra.join(' ')}" isn't part of \`eos ${command.path.join(' ')}\``] : [];
  const flags = new Set(command.args.flatMap(arg => [arg.flag, arg.name]));
  const lists = command.args.some(arg => arg.name === 'options');
  for (const word of all.slice(path.length)) {
    if (!word.startsWith('-') || word === '-' || /^-\d/.test(word)) continue;
    const name = word.replace(/^--?/, '').split('=')[0];
    if (name === 'q' || OWN.has(name) || flags.has(name) || (lists && LIST.has(name))) continue;
    problems.push(`\`eos ${command.path.join(' ')}\` has no --${name} (flags: ${[...flags].filter(flag => command.args.some(arg => arg.flag === flag)).map(flag => `--${flag}`).join(' ') || 'none'})`);
  }
  return problems;
}

/** Problems with a merchant skill's commands. */
export function checkSkill(text, manifest) {
  const problems = [];
  if (/```graphql/.test(text)) problems.push('shows a GraphQL block; show the eos command instead');
  for (const line of invocations(text)) problems.push(...checkInvocation(line, manifest));
  return [...new Set(problems)];
}

// Offline: node scripts/eos-commands.mjs manifest.json [skills/<name> ...]
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [manifestFile, ...folders] = process.argv.slice(2);
  if (!manifestFile) {
    console.error('usage: node scripts/eos-commands.mjs <manifest.json> [skill folder ...]');
    process.exit(2);
  }
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../skills');
  const targets = folders.length ? folders.map(folder => path.resolve(folder)) : readdirSync(root).map(name => path.join(root, name));
  let failed = 0;
  for (const folder of targets) {
    let text;
    try {
      text = readFileSync(path.join(folder, 'SKILL.md'), 'utf8');
    } catch {
      continue;
    }
    if (!/audiences:\s*\[[^\]]*merchant/.test(text)) continue;
    const references = (() => {
      try {
        return readdirSync(path.join(folder, 'references')).map(file => readFileSync(path.join(folder, 'references', file), 'utf8'));
      } catch {
        return [];
      }
    })();
    const problems = checkSkill([text, ...references].join('\n'), manifest);
    if (problems.length) {
      failed++;
      console.log(`${path.basename(folder)}:\n  - ${problems.join('\n  - ')}`);
    }
  }
  console.log(failed ? `\n${failed} skill(s) with problems` : 'Every merchant skill runs real eos commands.');
  process.exit(failed ? 1 : 0);
}
