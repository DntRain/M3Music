import assert from 'node:assert/strict';
import test from 'node:test';
import { queueWindow } from '../src/lib/playback';

test('a long radio queue retains the playing track and its successors', () => {
  const all = Array.from({ length: 132 }, (_, i) => i);
  for (const index of [0, 5, 99, 100, 125, 131]) {
    const result = queueWindow(all, index);
    assert.equal(result.tracks.length, 100);
    assert.equal(result.tracks[result.index], index);
    assert.equal(result.tracks[result.index + 1], all[index + 1]);
  }
  assert.equal(queueWindow(all, -1).index, -1);
});
