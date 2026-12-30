import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';
import { PRISMA_SCHEMA } from './src/database/prisma-schema';

config({ path: path.join(__dirname, '../../.env') });

function withSchema(url: string | undefined): string | undefined {
  if (!url) return url;
  const parsed = new URL(url);
  parsed.searchParams.set('schema', PRISMA_SCHEMA);
  return parsed.toString();
}

export default defineConfig({
  schema: path.join(__dirname, 'prisma', 'schema.prisma'),
  migrations: { path: path.join(__dirname, 'prisma', 'migrations') },
  datasource: { url: withSchema(process.env.DATABASE_URL)! },
});
