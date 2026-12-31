// Makes src/generated from src/schema.graphql: the schema's text as a module (what commerce mounts and the messaging
// service serves) and TypeScript types for it (GraphQL Code Generator). --check fails when the files are out of date,
// so CI catches a schema change nobody regenerated.
import { generate } from '@graphql-codegen/cli';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src/generated');
const sdl = readFileSync(path.join(root, 'src/schema.graphql'), 'utf8');
const header = '// Generated from src/schema.graphql by `yarn codegen`. Do not edit.\n';

/** What the schema needs around it to stand alone: commerce provides these; the messaging service declares them. */
export const BASE = 'scalar DateTime\nscalar JSON\ntype Query\ntype Mutation\n';

const schemaModule = `${header}/** The messaging GraphQL schema text (extensions of Query and Mutation), as commerce mounts it. */\nexport const SCHEMA = ${JSON.stringify(sdl)};\n\n/** The scalars and root types the schema extends, for serving it on its own. */\nexport const BASE = ${JSON.stringify(BASE)};\n`;

const [types] = await generate(
  {
    schema: [BASE, sdl],
    silent: true,
    generates: {
      'types.ts': {
        plugins: ['typescript', 'typescript-resolvers'],
        config: {
          scalars: { DateTime: 'Date | string', JSON: 'unknown' },
          enumsAsTypes: true,
          useTypeImports: true,
          avoidOptionals: { field: true, inputValue: false, object: false },
          maybeValue: 'T | null',
          contextType: '{ store: string; person: { userId: string } }',
        },
      },
    },
  },
  false,
);

const files = { 'schema.ts': schemaModule, 'types.ts': `${header}${types.content}` };
if (process.argv.includes('--check')) {
  const stale = Object.entries(files).filter(([name, content]) => {
    try {
      return readFileSync(path.join(out, name), 'utf8') !== content;
    } catch {
      return true;
    }
  });
  if (stale.length) {
    console.error(`src/generated is out of date (${stale.map(([name]) => name).join(', ')}): run \`yarn codegen\` in libs/messaging-contract`);
    process.exit(1);
  }
  console.log('src/generated matches src/schema.graphql');
} else {
  mkdirSync(out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(out, name), content);
  console.log(`Wrote ${Object.keys(files).map(name => `src/generated/${name}`).join(' and ')}`);
}
