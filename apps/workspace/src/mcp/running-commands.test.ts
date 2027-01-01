import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RunningCommands } from './running-commands';

const after = <T>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), ms));

describe('running commands', () => {
  it('answer a quick command with its result', async () => {
    const running = new RunningCommands<string>(200);
    assert.deepEqual(await running.run('chat', after(10, 'done')), { done: true, value: 'done' });
  });

  it('answer a long command with a job, and hand its result over once', async () => {
    const running = new RunningCommands<string>(50);
    const started = await running.run('chat', after(120, 'pushed'));
    assert.equal(started.done, false);
    const job = (started as { job: number }).job;
    assert.deepEqual(await running.collect('chat', job), { done: false });
    assert.deepEqual(await running.collect('chat', job), { done: true, value: 'pushed' });
    assert.deepEqual(await running.collect('chat', job), { unknown: true });
  });

  it("never hand one chat's job to another", async () => {
    const running = new RunningCommands<string>(20);
    const started = (await running.run('mine', after(60, 'secret'))) as { job: number };
    assert.deepEqual(await running.collect('theirs', started.job), { unknown: true });
  });
});
