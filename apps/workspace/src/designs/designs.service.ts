import { Injectable, OnModuleInit } from '@nestjs/common';
import { Artifacts, type ArtifactHooks, type CheckItem, SqlArtifactStore } from '@pgege/kaboo-workspace/artifacts';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { config } from '../config';
import { Database } from '../database';
import { Timings } from '../timings';
import { logLine } from '../logging';
import { type Brand, seedBrand } from './brand';
import { commerceSiteSettings, storefrontOptionsFromEnv, storefrontSandboxes, Storefronts } from './storefront';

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
  private readonly hooks: ArtifactHooks;
  private instance?: Artifacts;

  readonly storefronts: Storefronts;
  /** Previews being built, by commit: one build per commit, and callers wait on the same one. */
  private readonly building = new Map<string, Promise<void>>();

  constructor(
    private database: Database,
    private timings: Timings,
  ) {
    this.store = new SqlArtifactStore(this.database.query);
    const options = storefrontOptionsFromEnv();
    this.storefronts = new Storefronts(options, {
      provider: storefrontSandboxes(options),
      siteSettings: commerceSiteSettings(config.commerceUrl),
      onTiming: (step, ms, detail) => this.timings.record(`storefront:${step}`, ms, { ref: detail.commit, detail }),
    });
    // Storefront designs: build and type check before merging, page checks and the security scan before going live,
    // a preview of every change request push and every new version, and publishing to the edge.
    this.hooks = {
      checks: (tier, { artifact, commit, dir, tree }) =>
        this.timings.time(`checks:${tier}`, { ref: commit, detail: { store: artifact.owner, design: artifact.id } }, () =>
          tier === 'live' ? this.storefronts.liveChecks(artifact.owner, artifact.id, commit, dir) : this.buildChecks(artifact.owner, dir, tree, tier === 'merge'),
        ),
      buildPreview: async ({ artifact, commit, dir }) => {
        const built = await this.timings.time('preview', { ref: commit, detail: { store: artifact.owner, design: artifact.id, on: 'push' } }, () => this.storefronts.buildPreview(artifact.owner, artifact.id, commit, dir));
        if ('error' in built) logLine('warn', { context: 'designs', message: `Preview of ${artifact.id}@${commit.slice(0, 7)} failed: ${built.error}` });
      },
      deploy: async ({ artifact, version, dir }) => {
        const published = await this.timings.time('publish', { ref: version.commit, detail: { store: artifact.owner, design: artifact.id, version: version.number } }, () =>
          this.storefronts.publish(artifact.owner, artifact.id, version.number, version.commit, dir),
        );
        logLine('info', { context: 'designs', event: 'design.published', message: `${artifact.owner}: v${version.number} of ${artifact.id} live at ${published.url} (${published.deploymentId})` });
      },
      onMainMoved: async ({ artifact, version }) => this.preview(artifact.owner, artifact.id, version.commit),
    };
  }

  /**
   * The type check and production build, run once per set of files: a merge whose result is exactly the change
   * request's last push (it was up to date with main) reuses that push's results instead of building again.
   */
  private async buildChecks(owner: string, dir: string, tree: string, blocking: boolean): Promise<CheckItem[]> {
    const [kept] = await this.database.query('select items from ws_build_check where store = $1 and tree = $2', [owner, tree]);
    if (kept) return (kept.items as CheckItem[]).map(item => ({ ...item, blocks: blocking }));
    const items = await this.storefronts.buildChecks(owner, dir, blocking);
    if (!items.some(item => item.status === 'couldnt')) {
      await this.database.query('insert into ws_build_check (store, tree, items) values ($1, $2, $3) on conflict do nothing', [owner, tree, JSON.stringify(items)]);
    }
    return items;
  }

  /**
   * A commit's preview link once it's built; otherwise null, and it starts building (versions made before previews
   * existed, or imported, get theirs the first time someone asks).
   */
  async previewUrl(owner: string, artifactId: string, commit: string): Promise<string | null> {
    if (await this.storefronts.previewBuilt(owner, commit)) return this.storefronts.previewUrl(owner, commit);
    void this.preview(owner, artifactId, commit);
    return null;
  }

  /** A picture of a page of a commit's preview, building the preview first when it isn't yet. */
  async screenshot(owner: string, artifactId: string, commit: string, path: string, device: 'phone' | 'desktop'): Promise<string | null> {
    const started = performance.now();
    const ready = await this.storefronts.previewBuilt(owner, commit);
    if (!ready) await this.preview(owner, artifactId, commit);
    const waited = Math.round(performance.now() - started);
    if (!(await this.storefronts.previewBuilt(owner, commit))) return null;
    const picture = await this.storefronts.screenshot(owner, commit, path, device);
    this.timings.record('screenshot', performance.now() - started, { ref: commit, detail: { store: owner, design: artifactId, previewWasReady: ready, waitedForPreview: waited, device, path } });
    return picture;
  }

  private preview(owner: string, artifactId: string, commit: string): Promise<void> {
    const running = this.building.get(commit);
    if (running) return running;
    const work = this.buildPreviewOf(owner, artifactId, commit).finally(() => this.building.delete(commit));
    this.building.set(commit, work);
    return work;
  }

  private async buildPreviewOf(owner: string, artifactId: string, commit: string): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'design-preview-'));
    try {
      for (const [path, data] of Object.entries(await this.artifacts.files(artifactId, commit))) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), data);
      }
      const built = await this.timings.time('preview', { ref: commit, detail: { store: owner, design: artifactId, on: 'version or demand' } }, () => this.storefronts.buildPreview(owner, artifactId, commit, dir));
      if ('error' in built) logLine('warn', { context: 'designs', message: `Preview of ${artifactId}@${commit.slice(0, 7)} failed: ${built.error}` });
    } catch (error) {
      logLine('warn', { context: 'designs', message: `Preview of ${artifactId}@${commit.slice(0, 7)} couldn't run: ${String(error)}` });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async onModuleInit(): Promise<void> {
    await this.store.migrate();
    await this.database.query('create table if not exists ws_build_check (store text not null, tree text not null, items jsonb not null, created_at timestamptz not null default now(), primary key (store, tree))');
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
