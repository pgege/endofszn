import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DesignStore } from './live-checks';

/** The SQL the live checks use, over a map; kaboo's own tiers are recorded, not run. */
function fakeDatabase() {
  const live = new Map<string, { items: unknown; created_at: string }>();
  const kaboo: string[] = [];
  const query = async (sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> => {
    if (sql.includes('ws_live_check')) {
      const key = `${params[0]}/${params[1]}`;
      if (sql.startsWith('insert')) live.set(key, { items: JSON.parse(params[2] as string), created_at: (params[3] as Date).toISOString() });
      if (sql.startsWith('select')) return live.has(key) ? [live.get(key)!] : [];
      if (sql.startsWith('delete')) live.delete(key);
      return [];
    }
    kaboo.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
    return [];
  };
  return { query: query as unknown as ConstructorParameters<typeof DesignStore>[0], live, kaboo };
}

describe('live checks', () => {
  it('are kept per store and preview key, so new settings check again, and can be forgotten', async () => {
    const db = fakeDatabase();
    const store = new DesignStore(db.query);
    let ref = 'one';
    store.keyLiveChecksBy(async () => ({ store: 'tester', ref }));
    const items = [{ name: 'pages', status: 'failed' as const, message: 'blocked', blocks: true }];
    await store.putCheck({ artifactId: 'd', commit: 'c', tier: 'live', items, createdAt: new Date() });
    assert.deepEqual((await store.getCheck('d', 'c', 'live'))?.items, items);
    assert.deepEqual(db.kaboo, []);
    ref = 'two';
    assert.equal(await store.getCheck('d', 'c', 'live'), null);
    ref = 'one';
    await store.forgetLiveChecks('d', 'c');
    assert.equal(await store.getCheck('d', 'c', 'live'), null);
  });

  it('leave the other tiers to kaboo-workspace, per commit', async () => {
    const db = fakeDatabase();
    const store = new DesignStore(db.query);
    await store.putCheck({ artifactId: 'd', commit: 'c', tier: 'merge', items: [], createdAt: new Date() });
    await store.getCheck('d', 'c', 'merge');
    assert.equal(db.live.size, 0);
    assert.equal(db.kaboo.length, 2);
  });
});
