import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastValueFrom, of, throwError, toArray, concat } from 'rxjs';
import notices from '../dist/chat/run-notices.js';

const { endWithNotice, STOPPED } = notices;
const textOf = events => events.filter(event => event.type === 'TEXT_MESSAGE_CONTENT').map(event => event.delta).join('');

test('a finished run passes through unchanged', async () => {
  const events = [{ type: 'RUN_STARTED' }, { type: 'RUN_FINISHED' }];
  assert.deepEqual(await lastValueFrom(of(...events).pipe(endWithNotice(), toArray())), events);
});

test('a run the agent reports as failed says so before it ends', async () => {
  const events = await lastValueFrom(of({ type: 'RUN_STARTED' }, { type: 'RUN_ERROR', message: 'ValidationException: the model refused\nmore detail' }).pipe(endWithNotice(), toArray()));
  assert.equal(events.at(-1).type, 'RUN_ERROR');
  assert.match(textOf(events), /stopped before it finished \(ValidationException: the model refused\)/);
});

test('a broken stream ends with a message and a terminal event', async () => {
  const events = await lastValueFrom(concat(of({ type: 'RUN_STARTED' }), throwError(() => new Error('socket hang up'))).pipe(endWithNotice(), toArray()));
  assert.deepEqual(events.at(-1), { type: 'RUN_ERROR', message: 'socket hang up' });
  assert.match(textOf(events), /socket hang up/);
});

test('a run the agent reports as aborted says it stopped', async () => {
  const events = await lastValueFrom(of({ type: 'RUN_STARTED' }, { type: 'RUN_ERROR', message: 'This operation was aborted' }).pipe(endWithNotice(), toArray()));
  assert.equal(textOf(events), STOPPED);
});

test('a stopped run says it stopped', async () => {
  const stop = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
  const events = await lastValueFrom(concat(of({ type: 'RUN_STARTED' }), throwError(() => stop)).pipe(endWithNotice(), toArray()));
  assert.equal(textOf(events), STOPPED);
  assert.equal(events.at(-1).message, 'Stopped');
});
