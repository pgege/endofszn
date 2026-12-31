import { type CheckRecord, SqlArtifactStore } from '@pgege/kaboo-workspace/artifacts';

type Query = ConstructorParameters<typeof SqlArtifactStore>[0];

/** Where a commit's live checks belong: its store and its preview key (the files and the build's settings). */
export type LiveCheckKey = (artifactId: string, commit: string) => Promise<{ store: string; ref: string }>;

/**
 * kaboo-workspace's store, except that the live checks (the page checks, run on the version's preview) are kept per
 * preview key instead of per commit. They depend on more than the commit: the build's settings, the platform and the
 * store's pictures and products. So a changed setting or a platform fix checks again by itself, and `forget` lets
 * someone check again after something outside the code changed. The other tiers stay per commit.
 */
export class DesignStore extends SqlArtifactStore {
  private liveKey?: LiveCheckKey;

  constructor(private readonly run: Query) {
    super(run);
  }

  /** Set once the designs service can work out preview keys. */
  keyLiveChecksBy(key: LiveCheckKey): void {
    this.liveKey = key;
  }

  async migrate(): Promise<void> {
    await super.migrate();
    await this.run(
      'create table if not exists ws_live_check (store text not null, ref text not null, items jsonb not null, created_at timestamptz not null default now(), primary key (store, ref))',
    );
  }

  async putCheck(record: CheckRecord): Promise<void> {
    if (record.tier !== 'live') return super.putCheck(record);
    const { store, ref } = await this.keyOf(record.artifactId, record.commit);
    await this.run(
      `insert into ws_live_check (store, ref, items, created_at) values ($1, $2, $3, $4)
       on conflict (store, ref) do update set items = excluded.items, created_at = excluded.created_at`,
      [store, ref, JSON.stringify(record.items), record.createdAt],
    );
  }

  async getCheck(artifactId: string, commit: string, tier: string): Promise<CheckRecord | null> {
    if (tier !== 'live') return super.getCheck(artifactId, commit, tier);
    const { store, ref } = await this.keyOf(artifactId, commit);
    const [row] = await this.run('select items, created_at from ws_live_check where store = $1 and ref = $2', [store, ref]);
    return row ? { artifactId, commit, tier, items: row.items as CheckRecord['items'], createdAt: new Date(row.created_at as string) } : null;
  }

  /** Forgets a commit's live checks with the current settings, so the next ask runs them again. */
  async forgetLiveChecks(artifactId: string, commit: string): Promise<void> {
    const { store, ref } = await this.keyOf(artifactId, commit);
    await this.run('delete from ws_live_check where store = $1 and ref = $2', [store, ref]);
  }

  private keyOf(artifactId: string, commit: string): Promise<{ store: string; ref: string }> {
    if (!this.liveKey) throw new Error('Designs are still starting');
    return this.liveKey(artifactId, commit);
  }
}
