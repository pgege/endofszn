import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { draftBase, keepDraftFiles, startDraftAt } from './drafts';

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

/** A bare repository whose main holds versions 1 to 3 (each changing page.txt), as the design service keeps them. */
function designRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const repo = path.join(root, 'design.git');
  const work = path.join(root, 'work');
  git(root, 'init', '-q', '--bare', '--initial-branch=main', repo);
  git(root, 'clone', '-q', repo, work);
  const versions: string[] = [];
  for (const text of ['one', 'two', 'three']) {
    writeFileSync(path.join(work, 'page.txt'), `${text}\n`);
    writeFileSync(path.join(work, `${text}.txt`), `${text}\n`);
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', text);
    versions.push(git(work, 'rev-parse', 'HEAD'));
  }
  git(work, 'push', '-q', 'origin', 'main');
  return { root, repo, work, versions };
}

/** What kaboo-workspace's merge does: squash the draft onto main; returns the files of the result. */
function squash(root: string, repo: string, branch: string) {
  const dir = path.join(root, `merge-${Date.now()}`);
  git(root, 'clone', '-q', repo, dir);
  git(dir, 'merge', '--squash', `origin/${branch}`);
  return git(dir, 'ls-files').split('\n').sort().map(file => `${file}=${readFileSync(path.join(dir, file), 'utf8').trim()}`);
}

describe('drafts', () => {
  it('start from an older version, and merge as exactly the draft without the newer versions', async () => {
    const { root, repo, work, versions } = designRepo();
    git(repo, 'update-ref', 'refs/heads/cr/1-from-v1', versions[2]);
    await startDraftAt(repo, 'cr/1-from-v1', versions[2], versions[0]);
    assert.equal(await draftBase(repo, 'cr/1-from-v1'), versions[0]);
    // The draft's own change, pushed from a computer.
    git(work, 'fetch', '-q', 'origin');
    git(work, 'checkout', '-q', '-b', 'draft', 'origin/cr/1-from-v1');
    writeFileSync(path.join(work, 'page.txt'), 'one, with new hours\n');
    git(work, 'commit', '-q', '-am', 'new hours');
    git(work, 'push', '-q', 'origin', 'draft:cr/1-from-v1');
    const draft = git(work, 'rev-parse', 'HEAD^{tree}');

    assert.equal(await keepDraftFiles(repo, 'cr/1-from-v1', 'keep'), true);
    assert.equal(git(repo, 'rev-parse', 'refs/heads/cr/1-from-v1^{tree}'), draft);
    assert.deepEqual(squash(root, repo, 'cr/1-from-v1'), ['one.txt=one', 'page.txt=one, with new hours']);
  });

  it('leave a draft on the latest version as it is, so its merge combines as usual', async () => {
    const { root, repo, versions } = designRepo();
    git(repo, 'update-ref', 'refs/heads/cr/2-latest', versions[2]);
    assert.equal(await keepDraftFiles(repo, 'cr/2-latest', 'keep'), false);
    assert.equal(git(repo, 'rev-parse', 'refs/heads/cr/2-latest'), versions[2]);
    assert.ok(squash(root, repo, 'cr/2-latest').includes('three.txt=three'));
  });

  it("refuse to move a draft that already has work in it", async () => {
    const { repo, versions } = designRepo();
    git(repo, 'update-ref', 'refs/heads/cr/3-busy', versions[1]);
    await assert.rejects(startDraftAt(repo, 'cr/3-busy', versions[2], versions[0]));
    assert.equal(git(repo, 'rev-parse', 'refs/heads/cr/3-busy'), versions[1]);
  });
});
