import { Injectable, OnModuleInit } from '@nestjs/common';
import { Artifacts, type ArtifactHooks, SqlArtifactStore } from '@pgege/kaboo-workspace/artifacts';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { config } from '../config';
import { Database } from '../database';
import { logLine } from '../logging';
import { type Brand, seedBrand } from './brand';

/**
 * Files a design's repository refuses: pictures, video, documents and archives belong in the store as files
 * (Assets), referenced by id through the kit's Picture and Image. SVG stays allowed for small inline icons.
 */
export const REFUSED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'tif', 'tiff', 'bmp', 'ico', 'mp4', 'mov', 'webm', 'mp3', 'wav', 'pdf', 'psd', 'ai', 'zip', 'gz', 'tgz'];

/** Template folders that are build output or installed packages, never part of a design. */
const SKIPPED = new Set(['node_modules', 'build', 'dist', '.react-router', '.cache', '.turbo', 'project.json']);

/**
 * Storefront designs as git (kaboo-workspace artifacts): one bare repository per design under WORKSPACE_GIT_ROOT,
 * change requests, the merge queue, versions on main and the store's live pointer, with EndofSzn's storefront checks,
 * previews and publishing plugged in as hooks.
 */
@Injectable()
export class DesignsService implements OnModuleInit {
  readonly store: SqlArtifactStore;
  private hooks: ArtifactHooks = {};
  private instance?: Artifacts;

  constructor(private database: Database) {
    this.store = new SqlArtifactStore(this.database.query);
  }

  async onModuleInit(): Promise<void> {
    await this.store.migrate();
    this.instance = new Artifacts({
      store: this.store,
      root: config.gitRoot,
      refusedExtensions: REFUSED_EXTENSIONS,
      maxOpen: 20,
      hooks: {
        checks: (tier, context) => this.hooks.checks?.(tier, context) ?? Promise.resolve([]),
        buildPreview: context => this.hooks.buildPreview?.(context) ?? Promise.resolve(),
        deploy: context => this.hooks.deploy?.(context) ?? Promise.resolve(),
        onMainMoved: context => this.hooks.onMainMoved?.(context) ?? Promise.resolve(),
      },
    });
    logLine('info', { context: 'designs', message: `Designs in ${config.gitRoot}` });
  }

  get artifacts(): Artifacts {
    if (!this.instance) throw new Error('Designs are still starting');
    return this.instance;
  }

  /** The storefront logic (checks, previews, publishing) plugs in here. */
  use(hooks: ArtifactHooks): void {
    this.hooks = hooks;
  }

  /** A new design's files: the storefront template, seeded with the store's brand. */
  async starterFiles(brand: Brand | null): Promise<Record<string, Buffer>> {
    const root = config.templateDir;
    let files = new Map<string, Buffer>();
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (SKIPPED.has(entry.name) || entry.name.startsWith('.env')) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile()) files.set(relative(root, path).split(sep).join('/'), await readFile(path));
      }
    };
    await walk(root);
    if (!files.size) throw new Error(`The storefront template at ${root} has no files`);
    if (brand) files = seedBrand(files, brand);
    return Object.fromEntries(files);
  }
}
