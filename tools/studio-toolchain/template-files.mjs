import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'build', '.react-router', 'dist', 'coverage', '.git']);
const SKIP_FILES = new Set(['project.json', '.DS_Store']);
const SKIP_PATHS = new Set(['.studio/toolchain', '.studio/state', '.studio/cache']);

export async function templateFiles(dir) {
  const files = new Map();
  async function walk(prefix) {
    for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(relative)) await walk(`${relative}/`);
      } else if (entry.isFile() && !SKIP_FILES.has(entry.name)) {
        files.set(relative, await readFile(path.join(dir, relative)));
      }
    }
  }
  await walk('');
  return files;
}
