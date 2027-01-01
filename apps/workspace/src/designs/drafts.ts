import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Git in a design's bare repository, as the service (never through the push hooks, which are for computers). */
async function git(repo: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_NAME: 'EndofSzn', GIT_AUTHOR_EMAIL: 'designs@endofszn.com', GIT_COMMITTER_NAME: 'EndofSzn', GIT_COMMITTER_EMAIL: 'designs@endofszn.com' },
  });
  return stdout.trim();
}

const isAncestor = (repo: string, ancestor: string, of: string) =>
  run('git', ['merge-base', '--is-ancestor', ancestor, of], { cwd: repo }).then(
    () => true,
    () => false,
  );

/**
 * Points a new draft's branch at an older version, so the draft starts from that version's files and git knows where
 * it began. Only while the branch is untouched (still at the commit it was opened on): the update is a compare-and-swap.
 */
export async function startDraftAt(repo: string, branch: string, opened: string, version: string): Promise<void> {
  await git(repo, ['update-ref', `refs/heads/${branch}`, version, opened]);
}

/** The version commit a draft started from: where its branch leaves the main line. */
export function draftBase(repo: string, branch: string): Promise<string> {
  return git(repo, ['merge-base', 'refs/heads/main', `refs/heads/${branch}`]);
}

/**
 * Before a draft is merged: when newer versions were saved since it started, record the latest version as merged into
 * the draft while keeping the draft's own files (what `git merge -s ours main` does), so the squash merge that follows
 * makes the next version exactly the draft as previewed, with no conflicts and nothing from the newer versions. A draft
 * already on the latest version is left as it is. Returns whether the branch moved.
 */
export async function keepDraftFiles(repo: string, branch: string, message: string): Promise<boolean> {
  const tip = await git(repo, ['rev-parse', `refs/heads/${branch}`]);
  const main = await git(repo, ['rev-parse', 'refs/heads/main']);
  if (await isAncestor(repo, main, tip)) return false;
  const tree = await git(repo, ['rev-parse', `${tip}^{tree}`]);
  const commit = await git(repo, ['commit-tree', tree, '-p', tip, '-p', main, '-m', message]);
  await git(repo, ['update-ref', `refs/heads/${branch}`, commit, tip]);
  return true;
}
