import assert from 'node:assert/strict';
import test from 'node:test';
import { currentLyricIndex } from '../src/lib/lyrics';

const bundle = {
  synced: true,
  lines: [
    { text: 'intro' },
    { timeMs: 1000, text: 'first' },
    { timeMs: 3200, text: 'second' },
    { timeMs: 3200, text: 'third' },
  ],
};

test('synced lyrics follow playback across boundaries and backward seeks', () => {
  assert.equal(currentLyricIndex(bundle, 999), -1);
  assert.equal(currentLyricIndex(bundle, 1000), 1);
  assert.equal(currentLyricIndex(bundle, 3200), 3);
  assert.equal(currentLyricIndex(bundle, 6000), 3);
  assert.equal(currentLyricIndex(bundle, 3199), 1);
});

test('missing or unsynced lyrics do not highlight a line', () => {
  assert.equal(currentLyricIndex(null, 1000), -1);
  assert.equal(currentLyricIndex({ synced: true, lines: [] }, 1000), -1);
  assert.equal(currentLyricIndex({ ...bundle, synced: false }, 1000), -1);
});
