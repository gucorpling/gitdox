import test from 'node:test';
import assert from 'node:assert/strict';
import { createIdentityDraft } from './identityDraft.js';

test('identity drafts commit only the latest value after a typing pause', () => {
  const commits = [];
  const timers = new Map();
  let nextId = 0;
  const schedule = (callback, delay) => {
    assert.equal(delay, 300);
    const id = ++nextId;
    timers.set(id, callback);
    return id;
  };
  const draft = createIdentityDraft((value) => commits.push(value), 300, schedule, (id) => timers.delete(id));

  draft.update('Q');
  draft.update('Q42');
  assert.deepEqual(commits, []);
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  assert.deepEqual(commits, ['Q42']);
  assert.equal(draft.hasPending(), false);
  assert.equal(timers.size, 0);
});

test('flushing commits empty values immediately and cancels the pending timer', () => {
  const commits = [];
  const timers = new Map();
  const draft = createIdentityDraft(
    (value) => commits.push(value),
    300,
    (callback) => { timers.set(1, callback); return 1; },
    (id) => timers.delete(id)
  );
  draft.update('');
  assert.equal(draft.hasPending(), true);
  draft.flush();
  draft.flush();
  assert.deepEqual(commits, ['']);
  assert.equal(timers.size, 0);
});

test('identity commits trim surrounding whitespace but preserve internal whitespace', () => {
  const commits = [];
  let scheduled;
  const draft = createIdentityDraft(
    (value) => commits.push(value),
    300,
    (callback) => { scheduled = callback; return 1; },
    () => {}
  );

  draft.update(' \tJane  Doe\n ');
  scheduled();
  draft.update(' \t ');
  draft.flush();
  assert.deepEqual(commits, ['Jane  Doe', '']);
});
