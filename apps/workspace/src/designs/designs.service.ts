import { Injectable, OnModuleInit } from '@nestjs/common';
import { Artifacts, describeChecks, type AcceptedPush, type ArtifactHooks, type CheckItem, type PreviewScreen } from '@pgege/kaboo-workspace/artifacts';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { CommerceClient } from '../commerce.client';
import { config } from '../config';
import { Database } from '../database';
import { Timings } from '../timings';
import { logLine } from '../logging';
import { type Brand, seedBrand } from './brand';
import { commerceSiteSettings, contentKey, storefrontOptionsFromEnv, storefrontSandboxes, Storefronts } from './storefront';
import { draftBase, keepDraftFiles, startDraftAt } from './drafts';
import { DesignStore } from './live-checks';
import { buildProblem, readDesign } from './storefront/build';
import type { ScreenshotFrame } from './storefront/page-checks';

/**
 * Files a design's repository refuses: pictures, video, documents and archives belong in the store as files
 * (Assets), referenced by id through the kit's Picture and Image. SVG stays allowed for small inline icons.
 */
export const REFUSED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'tif', 'tiff', 'bmp', 'ico', 'mp4', 'mov', 'webm', 'mp3', 'wav', 'pdf', 'psd', 'ai', 'zip', 'gz', 'tgz'];

/** The files the storefront template keeps as they are (its manifest's `protected` list): the kit's plumbing. */
async function protectedPaths(): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(config.templateDir, '.studio', 'manifest.json'), 'utf8').catch(() => '{}')) as { protected?: string[] };
  return manifest.protected ?? [];
}

/** A revision's preview: being built, ready at its address, or failed with the end of the build's output. */
export interface PreviewState {
  /** `none` only when asked not to build: nothing has built these files yet. */
  status: 'building' | 'ready' | 'failed' | 'none';
  url: string | null;
  /** The preview's small picture for lists, once taken. */
  thumbnail: string | null;
  problem: string | null;
}


/** A pushed commit's checks, and its preview once they've built it. */
interface CheckedPush {
  checks: CheckItem[];
  preview: PreviewState | null;
}

const asFiles = (record: Record<string, string | Buffer>) => new Map(Object.entries(record).map(([path, data]) => [path, Buffer.isBuffer(data) ? data : Buffer.from(data)]));

/** Template folders that are build output or installed packages, never part of a design. */
const SKIPPED = new Set(['node_modules', 'build', 'dist', '.react-router', '.cache', '.turbo', 'project.json']);

/**
 * Storefront designs as git (kaboo-workspace artifacts): one bare repository per design under WORKSPACE_GIT_ROOT,
 * change requests, the merge queue, versions on main and the store's live pointer, with EndofSzn's storefront checks,
 * previews and publishing plugged in as hooks.
 */
@Injectable()
export class DesignsService implements OnModuleInit {
  readonly store: DesignStore;
  private readonly hooks: ArtifactHooks;
  private instance?: Artifacts;

  readonly storefronts: Storefronts;
  /** Previews being built, by store and preview key: one build per key, and callers wait on the same one. */
  private readonly building = new Map<string, Promise<void>>();
  /** Drafts' pushed commits being checked, by design and commit: one run per commit, and callers wait on the same one. */
  private readonly checking = new Map<string, Promise<CheckedPush>>();
  /** Previews that failed to build, by store and preview key, with why: shown instead of building again on every visit. */
  private readonly failures = new Map<string, string>();
  /** The files key of a design's commit (commits never change). */
  private readonly filesKeys = new Map<string, string>();
  /** Live renders by store; `again` means changes arrived while one ran. */
  private readonly renders = new Map<string, { again: boolean }>();

  constructor(
    private database: Database,
    private timings: Timings,
    private commerce: CommerceClient,
  ) {
    this.store = new DesignStore(this.database.query);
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
          tier === 'live'
            ? this.storefronts.liveChecks(artifact.owner, dir)
            : tier === 'push'
              ? this.pushChecks(artifact.owner, dir, tree)
              : this.buildChecks(artifact.owner, dir, tree, true),
        ),
      // After a push's checks, which built its preview too (or recorded why the build failed): this only builds when
      // the checks were reused from identical files built under other settings.
      buildPreview: async ({ artifact, dir }) => {
        const files = await readDesign(dir);
        const ref = await this.refOfFiles(artifact.owner, files);
        if (this.failures.has(`${artifact.owner}:${ref}`)) return;
        await this.build(artifact.owner, ref, files, 'push');
      },
      deploy: async ({ artifact, version, dir }) => {
        const published = await this.timings.time('publish', { ref: version.commit, detail: { store: artifact.owner, design: artifact.id, version: version.number } }, () =>
          this.storefronts.publish(artifact.owner, artifact.id, version.number, version.commit, dir),
        );
        await this.recordDeployment(artifact.owner, artifact.id, version.number, version.commit, published.deploymentId);
        logLine('info', { context: 'designs', event: 'design.published', message: `${artifact.owner}: v${version.number} of ${artifact.id} live at ${published.url} (${published.deploymentId})` });
      },
      // Usually the change request's last push, already built; otherwise built without holding up the merge.
      onMainMoved: async ({ artifact, version }) =>
        void this.filesAt(artifact.id, version.commit)
          .then(async files => this.build(artifact.owner, await this.refOfFiles(artifact.owner, files), files, 'version'))
          .catch(reason => logLine('warn', { context: 'designs', message: `Building ${artifact.owner}'s version ${version.commit.slice(0, 7)} failed: ${String(reason)}` })),
    };
  }

  /**
   * A push's type check and production build, with its preview from the same build (one install, one build). Kept
   * per set of files like the merge tier's, so a merge of exactly this push reuses them.
   */
  private async pushChecks(owner: string, dir: string, tree: string): Promise<CheckItem[]> {
    const [kept] = await this.database.query('select items from ws_build_check where store = $1 and tree = $2', [owner, tree]);
    if (kept) return (kept.items as CheckItem[]).map(item => ({ ...item, blocks: false }));
    const files = await readDesign(dir);
    const checked = await this.timings.time('preview', { ref: tree, detail: { store: owner, on: 'push' } }, () => this.storefronts.checkAndPreview(owner, files));
    if ('error' in checked.preview) this.failed(owner, checked.ref, checked.preview.error);
    else this.failures.delete(`${owner}:${checked.ref}`);
    void this.updated(owner, 'preview');
    if (!checked.checks.some(item => item.status === 'couldnt')) {
      await this.database.query('insert into ws_build_check (store, tree, items) values ($1, $2, $3) on conflict do nothing', [owner, tree, JSON.stringify(checked.checks)]);
    }
    return checked.checks;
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
   * Starts an open, untouched draft from an older version instead of the latest: its branch is pointed at that version's
   * commit, so its files are that version's and git knows where it began.
   */
  async startDraftFrom(owner: string, artifactId: string, number: number, version: number): Promise<void> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact || artifact.owner !== owner) throw new Error(`No design ${artifactId}`);
    const cr = await this.store.getChangeRequest(artifactId, number);
    if (!cr || cr.status !== 'open') throw new Error(`Draft ${number} isn't open`);
    const commit = await this.artifacts.resolve(artifactId, `v${version}`);
    await startDraftAt(this.artifacts.repoPath(artifactId), cr.branch, cr.baseCommit, commit).catch(() => {
      throw new Error(`Draft ${number} already has work in it, so it can't start from version ${version}: open a new draft from version ${version} instead`);
    });
  }

  /**
   * Each open draft of a design: the version it started from (where its branch leaves the main line) and whether it
   * has any work yet (commits past that start), and whether its latest push is being checked right now.
   */
  async draftBases(owner: string, artifactId: string): Promise<Array<{ changeRequest: number; branch: string; version: number | null; changed: boolean; checking: boolean }>> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact || artifact.owner !== owner) throw new Error(`No design ${artifactId}`);
    const versionOf = new Map((await this.store.versions(artifactId)).map(version => [version.commit, version.number]));
    const repo = this.artifacts.repoPath(artifactId);
    const open = await this.store.changeRequests(artifactId, 'open');
    return Promise.all(
      open.map(async cr => {
        const base = await draftBase(repo, cr.branch).catch(() => '');
        const tip = await this.artifacts.resolve(artifactId, `cr/${cr.number}`).catch(() => base);
        return { changeRequest: cr.number, branch: cr.branch, version: versionOf.get(base) ?? null, changed: tip !== base, checking: this.checking.has(`${artifactId}:${tip}`) };
      }),
    );
  }

  /**
   * Before merging a draft: if newer versions were saved since it started, it keeps its own files (see keepDraftFiles),
   * so the next version is exactly the draft as previewed.
   */
  async prepareMerge(owner: string, artifactId: string, number: number): Promise<void> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact || artifact.owner !== owner) return;
    const cr = await this.store.getChangeRequest(artifactId, number);
    if (!cr || cr.status !== 'open') return;
    await keepDraftFiles(this.artifacts.repoPath(artifactId), cr.branch, `Keep draft ${number}'s files as the next version`);
  }

  /** A commit's preview link once it's built, else null; never starts a build (opening a design shouldn't build every version). */
  async previewUrl(owner: string, artifactId: string, commit: string): Promise<string | null> {
    const ref = await this.storefronts.previewRef(owner, await this.filesKeyOf(artifactId, commit));
    return (await this.storefronts.previewBuilt(owner, ref)) ? this.storefronts.previewUrl(owner, ref) : null;
  }

  /** A revision's preview as the design page shows it; starts building it when nothing has. */
  async previewOf(owner: string, artifactId: string, revision: string, build = true): Promise<PreviewState> {
    const files = await this.filesAt(artifactId, await this.commitOf(owner, artifactId, revision));
    return this.stateOf(owner, files, build);
  }

  /** Forgets a failed preview and builds it again (it failed for a reason outside the code, such as a service briefly down). */
  async previewAgain(owner: string, artifactId: string, revision: string): Promise<PreviewState> {
    const files = await this.filesAt(artifactId, await this.commitOf(owner, artifactId, revision));
    this.failures.delete(`${owner}:${await this.refOfFiles(owner, files)}`);
    return this.stateOf(owner, files);
  }

  /** A picture of a page of a commit's preview, building the preview first when it isn't yet. */
  async screenshot(owner: string, artifactId: string, commit: string, path: string, screen: PreviewScreen, frame: ScreenshotFrame = {}): Promise<string | null> {
    const started = performance.now();
    const files = await this.filesAt(artifactId, commit);
    const ref = await this.refOfFiles(owner, files);
    const ready = await this.storefronts.previewBuilt(owner, ref);
    if (!ready) await this.build(owner, ref, files, 'screenshot');
    const waited = Math.round(performance.now() - started);
    if (!(await this.storefronts.previewBuilt(owner, ref))) return null;
    const picture = await this.storefronts.screenshot(owner, ref, path, screen, frame);
    this.timings.record('screenshot', performance.now() - started, { ref: commit, detail: { store: owner, design: artifactId, previewWasReady: ready, waitedForPreview: waited, ...screen, path, ...frame } });
    return picture;
  }

  private async stateOf(owner: string, files: Map<string, Buffer>, build = true): Promise<PreviewState> {
    const ref = await this.refOfFiles(owner, files);
    if (await this.storefronts.previewBuilt(owner, ref)) return { status: 'ready', url: this.storefronts.previewUrl(owner, ref), thumbnail: await this.storefronts.thumbnailUrl(owner, ref), problem: null };
    const problem = this.failures.get(`${owner}:${ref}`);
    if (problem) return { status: 'failed', url: null, thumbnail: null, problem };
    if (this.building.has(`${owner}:${ref}`)) return { status: 'building', url: null, thumbnail: null, problem: null };
    if (!build) return { status: 'none', url: null, thumbnail: null, problem: null };
    void this.build(owner, ref, files, 'asked');
    return { status: 'building', url: null, thumbnail: null, problem: null };
  }

  /**
   * Builds a preview once per store and contents (callers wait on the same build), remembers a failure, and tells
   * commerce either way, so an open design page shows the result at once.
   */
  private build(owner: string, ref: string, files: Map<string, Buffer>, on: string): Promise<void> {
    const key = `${owner}:${ref}`;
    const running = this.building.get(key);
    if (running) return running;
    const work = (async () => {
      try {
        const built = await this.timings.time('preview', { ref, detail: { store: owner, on } }, () => this.storefronts.buildPreview(owner, files));
        // The build's own key: the store's settings could have changed since `ref` was worked out.
        if ('error' in built) this.failed(owner, built.ref, built.error);
        else this.failures.delete(`${owner}:${built.ref}`);
      } catch (error) {
        this.failed(owner, ref, `The preview couldn't run: ${String(error)}`);
      }
      await this.updated(owner, 'preview');
    })().finally(() => this.building.delete(key));
    this.building.set(key, work);
    return work;
  }

  /** Tells the store's open design pages to ask again (a preview finished, or a draft's checks started or finished). */
  private updated(owner: string, change: 'preview' | 'checks'): Promise<void> {
    return this.commerce.designsUpdated(owner, change).catch(reason => logLine('warn', { context: 'designs', message: `Telling commerce about ${owner}'s ${change} failed: ${String(reason)}` }));
  }

  private failed(owner: string, ref: string, error: string): void {
    this.failures.set(`${owner}:${ref}`, buildProblem(error));
    logLine('warn', { context: 'designs', message: `Preview ${ref.slice(0, 7)} for ${owner} failed: ${error}` });
  }

  private async commitOf(owner: string, artifactId: string, revision: string): Promise<string> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact || artifact.owner !== owner) throw new Error(`No design ${artifactId}`);
    return this.artifacts.resolve(artifactId, revision);
  }

  private async filesAt(artifactId: string, commit: string): Promise<Map<string, Buffer>> {
    const files = asFiles(await this.artifacts.files(artifactId, commit));
    this.filesKeys.set(`${artifactId}@${commit}`, contentKey(files));
    return files;
  }

  /** A commit's files as one key (`contentKey`), remembered per commit since a commit's files never change. */
  private async filesKeyOf(artifactId: string, commit: string): Promise<string> {
    return this.filesKeys.get(`${artifactId}@${commit}`) ?? contentKey(await this.filesAt(artifactId, commit));
  }

  /** The preview key of these files with the store's current settings. */
  private refOfFiles(owner: string, files: Map<string, Buffer>): Promise<string> {
    return this.storefronts.previewRef(owner, contentKey(files));
  }

  /** A version's live checks run again (after something outside its code changed: a picture added, a service back). */
  async checkAgain(owner: string, artifactId: string, version: number): Promise<CheckItem[]> {
    const commit = await this.commitOf(owner, artifactId, `v${version}`);
    await this.store.forgetLiveChecks(artifactId, commit);
    return this.artifacts.liveChecks(artifactId, version);
  }

  async onModuleInit(): Promise<void> {
    this.store.keyLiveChecksBy(async (artifactId, commit) => {
      const artifact = await this.store.getArtifact(artifactId);
      if (!artifact) throw new Error(`No design ${artifactId}`);
      return { store: artifact.owner, ref: await this.storefronts.previewRef(artifact.owner, await this.filesKeyOf(artifactId, commit)) };
    });
    await this.store.migrate();
    await this.database.query(
      'create table if not exists ws_deployment (store text primary key, artifact text not null, version integer not null, commit text not null, deployment text not null, published_at timestamptz not null default now())',
    );
    await this.database.query('create table if not exists ws_build_check (store text not null, tree text not null, items jsonb not null, created_at timestamptz not null default now(), primary key (store, tree))');
    this.instance = new Artifacts({
      store: this.store,
      root: config.gitRoot,
      refusedExtensions: REFUSED_EXTENSIONS,
      protectedPaths: await protectedPaths(),
      maxOpen: 20,
      hooks: {
        checks: (tier, context) => this.hooks.checks?.(tier, context) ?? Promise.resolve([]),
        buildPreview: context => this.hooks.buildPreview?.(context) ?? Promise.resolve(),
        deploy: context => this.hooks.deploy?.(context) ?? Promise.resolve(),
        onMainMoved: context => this.hooks.onMainMoved?.(context) ?? Promise.resolve(),
      },
    });
    logLine('info', { context: 'designs', message: `Designs in ${config.gitRoot}` });
    // An environment brought up again has an empty edge routing store while we still know what each store has live.
    void this.syncAllRouting();
  }

  private async recordDeployment(store: string, artifact: string, version: number, commit: string, deployment: string): Promise<void> {
    await this.database.query(
      `insert into ws_deployment (store, artifact, version, commit, deployment) values ($1, $2, $3, $4, $5)
       on conflict (store) do update set artifact = excluded.artifact, version = excluded.version, commit = excluded.commit, deployment = excluded.deployment, published_at = now()`,
      [store, artifact, version, commit, deployment],
    );
  }

  /** Points the store's current address at its live deployment (its address changed, or the edge lost its routing). */
  async syncRouting(store: string): Promise<boolean> {
    const [row] = await this.database.query('select deployment from ws_deployment where store = $1', [store]);
    if (!row) return false;
    await this.storefronts.routeTo(store, row.deployment as string);
    return true;
  }

  private async syncAllRouting(): Promise<void> {
    const rows = await this.database.query('select store from ws_deployment');
    for (const row of rows) {
      await this.syncRouting(row.store as string).catch(error => logLine('warn', { context: 'designs', message: `Routing ${String(row.store)} failed: ${String(error)}` }));
    }
    if (rows.length) logLine('info', { context: 'designs', message: `Edge routing synced for ${rows.length} stores` });
  }

  /**
   * The catalog or the store changed: publish the live version again, so its prerendered pages show today's products,
   * prices and stock. Changes that arrive while a render runs are covered by one more render after it: one at a time
   * per store, at most one waiting, whatever the number of changes.
   */
  rerender(store: string): void {
    const state = this.renders.get(store);
    if (state) {
      state.again = true;
      return;
    }
    const run = async (): Promise<void> => {
      const entry = { again: false };
      this.renders.set(store, entry);
      try {
        await this.timings.time('rerender', { detail: { store } }, () => this.republish(store));
      } catch (error) {
        logLine('warn', { context: 'designs', message: `Rendering ${store}'s pages again failed: ${String(error)}` });
      }
      this.renders.delete(store);
      if (entry.again) await run();
    };
    void run();
  }

  private async republish(store: string): Promise<void> {
    const live = await this.store.getLive(store);
    if (!live) return;
    const dir = await mkdtemp(join(tmpdir(), 'design-render-'));
    try {
      for (const [path, data] of Object.entries(await this.artifacts.files(live.artifactId, live.commit))) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), data);
      }
      const published = await this.storefronts.publish(store, live.artifactId, live.version, live.commit, dir);
      await this.recordDeployment(store, live.artifactId, live.version, live.commit, published.deploymentId);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  get artifacts(): Artifacts {
    if (!this.instance) throw new Error('Designs are still starting');
    return this.instance;
  }

  /**
   * A push's checks and preview, as a background task's work: one build, then what the person and the assistant see
   * (each check, the preview's address or why it didn't build). A failed check or preview makes the task failed.
   */
  async checkPush(push: AcceptedPush): Promise<{ status: 'passed' | 'failed' | 'couldnt'; summary: string; result: { lines: string[]; preview: string | null } }> {
    const checked = await this.checkOnce(push);
    const preview = checked.preview;
    const previewLine =
      preview?.status === 'ready'
        ? `preview  ${preview.url}`
        : preview?.status === 'failed'
          ? `preview  failed to build:\n${(preview.problem ?? '').split('\n').slice(0, 12).map(text => `  ${text}`).join('\n')}`
          : 'preview  not built';
    const failed = checked.checks.filter(item => item.status === 'failed').map(item => item.name);
    const couldnt = checked.checks.filter(item => item.status === 'couldnt').map(item => item.name);
    const previewFailed = preview?.status === 'failed';
    const status = failed.length || previewFailed ? 'failed' : couldnt.length ? 'couldnt' : 'passed';
    const summary =
      status === 'passed'
        ? preview?.status === 'ready'
          ? 'checks passed, preview ready'
          : 'checks passed'
        : [failed.length ? `${failed.join(' and ')} failed` : '', couldnt.length ? `${couldnt.join(' and ')} couldn't run` : '', previewFailed && !failed.length ? 'the preview failed to build' : '']
            .filter(Boolean)
            .join('; ');
    return { status, summary, result: { lines: [...describeChecks({ ...push, checks: checked.checks }), previewLine], preview: preview?.status === 'ready' ? preview.url : null } };
  }

  /**
   * A draft's latest push checked again, from the dashboard: checks that already ran for these files are kept (the
   * same files give the same result), checks that couldn't run run again, and a failed preview is built again (it may
   * have failed for a reason outside the code). Joins a run already checking that commit.
   */
  async checkDraft(owner: string, artifactId: string, number: number): Promise<CheckItem[]> {
    const artifact = await this.store.getArtifact(artifactId);
    if (!artifact || artifact.owner !== owner) throw new Error(`No design ${artifactId}`);
    const changeRequest = (await this.store.changeRequests(artifactId, 'open')).find(item => item.number === number);
    if (!changeRequest) throw new Error(`Draft ${number} isn't open`);
    const commit = await this.artifacts.resolve(artifactId, `cr/${number}`);
    this.failures.delete(`${owner}:${await this.refOfFiles(owner, await this.filesAt(artifactId, commit))}`);
    return (await this.checkOnce({ artifactId, changeRequest, commit })).checks;
  }

  /**
   * Checks a pushed commit once (a push's task and the dashboard share the run), telling the store's design pages when
   * it starts and ends so they can say it's being checked.
   */
  private checkOnce(push: AcceptedPush): Promise<CheckedPush> {
    const key = `${push.artifactId}:${push.commit}`;
    const running = this.checking.get(key);
    if (running) return running;
    const work = (async () => {
      let owner: string | null = null;
      try {
        const artifact = await this.store.getArtifact(push.artifactId);
        if (!artifact) throw new Error(`No design ${push.artifactId}`);
        owner = artifact.owner;
        void this.updated(owner, 'checks');
        const { checks } = await this.artifacts.checkPush(push);
        const preview = await this.previewOf(owner, artifact.id, push.commit, false).catch(() => null);
        return { checks, preview };
      } finally {
        this.checking.delete(key);
        if (owner) void this.updated(owner, 'checks');
      }
    })();
    this.checking.set(key, work);
    return work;
  }

  /** A push's accepted form again, from a checks task's subject, to run it again after a restart; null when it's gone. */
  async acceptedPush(subject: Record<string, string> | undefined): Promise<AcceptedPush | null> {
    if (!subject?.design || !subject.changeRequest || !subject.commit) return null;
    const changeRequest = (await this.store.changeRequests(subject.design, 'open')).find(item => String(item.number) === subject.changeRequest);
    return changeRequest ? { artifactId: subject.design, changeRequest, commit: subject.commit } : null;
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
