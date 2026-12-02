import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cyclePlayMode,
  insertPlayNext,
  moveInQueue,
  pickNextQueueIndex,
  pickPrevQueueIndex,
  removeFromQueue,
} from '@m3/shared';

test('cyclePlayMode rotates through order -> repeat-all -> repeat-one -> shuffle -> order', () => {
  let mode = cyclePlayMode('order');
  assert.equal(mode, 'repeat-all');
  mode = cyclePlayMode(mode);
  assert.equal(mode, 'repeat-one');
  mode = cyclePlayMode(mode);
  assert.equal(mode, 'shuffle');
  mode = cyclePlayMode(mode);
  assert.equal(mode, 'order');
});

test('pickNextQueueIndex and pickPrevQueueIndex handle all 4 play modes', () => {
  assert.equal(pickNextQueueIndex(0, -1, 'order'), null);
  assert.equal(pickPrevQueueIndex(0, -1, 'order'), null);

  // order: stops at end when auto-advancing, wraps on manual next
  assert.equal(pickNextQueueIndex(3, 1, 'order', { isAutoAdvance: true }), 2);
  assert.equal(
    pickNextQueueIndex(3, 2, 'order', { isAutoAdvance: true }),
    null,
  );
  assert.equal(pickNextQueueIndex(3, 2, 'order', { isAutoAdvance: false }), 0);

  // repeat-all: always wraps
  assert.equal(
    pickNextQueueIndex(3, 2, 'repeat-all', { isAutoAdvance: true }),
    0,
  );
  assert.equal(pickPrevQueueIndex(3, 0, 'repeat-all'), 2);

  // repeat-one: stays on current track on auto-advance, advances on manual next
  assert.equal(
    pickNextQueueIndex(3, 1, 'repeat-one', { isAutoAdvance: true }),
    1,
  );
  assert.equal(
    pickNextQueueIndex(3, 1, 'repeat-one', { isAutoAdvance: false }),
    2,
  );

  // shuffle: never repeats current track when queueLength > 1
  for (const r of [0, 0.35, 0.7, 0.999]) {
    const next = pickNextQueueIndex(4, 2, 'shuffle', { random: () => r });
    assert.notEqual(next, 2);
    assert.ok(next !== null && next >= 0 && next < 4);
    const prev = pickPrevQueueIndex(4, 2, 'shuffle', { random: () => r });
    assert.notEqual(prev, 2);
    assert.ok(prev !== null && prev >= 0 && prev < 4);
  }
  assert.equal(pickNextQueueIndex(1, 0, 'shuffle', { random: () => 0 }), 0);
});

test('removeFromQueue keeps active index aligned across removals', () => {
  const q = ['a', 'b', 'c', 'd'];

  // remove before active
  assert.deepEqual(removeFromQueue(q, 2, 0), {
    queue: ['b', 'c', 'd'],
    nextIndex: 1,
    removedActive: false,
  });

  // remove after active
  assert.deepEqual(removeFromQueue(q, 1, 3), {
    queue: ['a', 'b', 'c'],
    nextIndex: 1,
    removedActive: false,
  });

  // remove active (middle & last)
  assert.deepEqual(removeFromQueue(q, 1, 1), {
    queue: ['a', 'c', 'd'],
    nextIndex: 1,
    removedActive: true,
  });
  assert.deepEqual(removeFromQueue(q, 3, 3), {
    queue: ['a', 'b', 'c'],
    nextIndex: 2,
    removedActive: true,
  });

  // remove last remaining item
  assert.deepEqual(removeFromQueue(['only'], 0, 0), {
    queue: [],
    nextIndex: -1,
    removedActive: true,
  });
});

test('moveInQueue tracks active index when reordering in either direction', () => {
  const q = ['a', 'b', 'c', 'd'];

  // moving active track
  assert.deepEqual(moveInQueue(q, 1, 1, 3), {
    queue: ['a', 'c', 'd', 'b'],
    nextIndex: 3,
  });

  // moving before-active past active
  assert.deepEqual(moveInQueue(q, 2, 0, 3), {
    queue: ['b', 'c', 'd', 'a'],
    nextIndex: 1,
  });

  // moving after-active before active
  assert.deepEqual(moveInQueue(q, 1, 3, 0), {
    queue: ['d', 'a', 'b', 'c'],
    nextIndex: 2,
  });
});

test('insertPlayNext inserts right after current track or moves existing track cleanly', () => {
  const a = { canonicalId: 'a' };
  const b = { canonicalId: 'b' };
  const c = { canonicalId: 'c' };
  const d = { canonicalId: 'd' };

  // insert new track after currentIndex 1
  assert.deepEqual(insertPlayNext([a, b, c], 1, d), {
    queue: [a, b, d, c],
    nextIndex: 1,
  });

  // move earlier track after currentIndex (shifts currentIndex left)
  assert.deepEqual(insertPlayNext([a, b, c, d], 2, a), {
    queue: [b, c, a, d],
    nextIndex: 1,
  });

  // no-op when inserting currently active track
  assert.deepEqual(insertPlayNext([a, b, c], 1, b), {
    queue: [a, b, c],
    nextIndex: 1,
  });
});
