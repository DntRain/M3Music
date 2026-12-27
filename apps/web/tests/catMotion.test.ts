import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCatMotion, createInteractiveCat } from '../src/lib/catMotion';

const folder = new URL('../src/vendor/cat-cursor/', import.meta.url);

const { clips } = (
  globalThis as typeof globalThis & {
    CatClips: {
      clips: Record<string, { pose: (phase: number) => { root: { yaw: number } } }>;
    };
  }
).CatClips;

test('Cat Cursor modules match the supplied SHA256SUMS', () => {
  const sums = readFileSync(new URL('SHA256SUMS', folder), 'utf8');
  for (const line of sums.trim().split('\n')) {
    const [digest, file] = line.split(/\s+/);
    const contents = readFileSync(new URL(file, folder));
    assert.equal(createHash('sha256').update(contents).digest('hex'), digest, file);
  }
});

test('all 16 walk frames use the source pose and advance 40 units in 0.72s', () => {
  const step = createCatMotion(false);
  const start = step(0, 720, false).offset;
  for (let i = 0; i <= 16; i++) {
    const { pose, offset } = step(i === 0 ? 0 : 0.72 / 16, 720, false);
    const expected = clips.walk.pose((i % 16) / 16);
    expected.root.yaw = -Math.PI / 2;
    assert.deepEqual(pose, expected);
    assert.ok(Math.abs(start - offset - i * 2.5) < 1e-8);
  }
});

test('all 32 seated frames use the source hero angle and never drift or fall asleep', () => {
  const step = createCatMotion(true);
  for (let i = 0; i <= 96; i++) {
    const { pose, offset } = step(i ? 4 / 32 : 0, 720, true);
    const expected = clips.sit.pose((i % 32) / 32);
    expected.root.yaw = -Math.PI / 4;
    assert.deepEqual(pose, expected);
    assert.equal(offset, 360);
  }
});

test('playback freezes travel mid-stride and reversing the transition preserves the pose', () => {
  const step = createCatMotion(false);
  const start = step(0.2, 720, false);
  assert.deepEqual(step(0, 720, true), start);
  for (let i = 0; i < 75; i++) {
    const pose = step(1 / 60, 720, true);
    assert.equal(pose.offset, start.offset);
    assert.deepEqual(step(0, 720, false), pose);
  }
  const resized = step(0, 360, true);
  assert.equal(resized.offset, start.offset / 2);
  assert.equal(resized.pose.root.yaw, -Math.PI / 4);
  for (let i = 0; i < 75; i++) step(1 / 60, 360, false);
  assert.ok(step(0, 360, false).offset < resized.offset);
});

test('the cat turns at both ends and stays inside a narrow rail', () => {
  const step = createCatMotion(false);
  const headings = new Set<number>();
  const width = 73.65;
  for (let i = 0; i < 1000; i++) {
    const { pose, offset } = step(1 / 60, width, false);
    assert.ok(offset >= 0 && offset <= width);
    if (offset === 0 || offset === width) {
      if (pose.root.yaw === -Math.PI / 4) headings.add(offset);
    }
  }
  assert.deepEqual(headings, new Set([0, width]));
});

test('reduced motion is static and zero travel is safe', () => {
  const step = createCatMotion(false);
  const fixed = step(0, 240, false, true);
  assert.deepEqual(step(0.5, 240, true, true), fixed);
  assert.equal(step(0.1, 0, false).offset, 0);
  assert.ok(Number.isFinite(step(0.1, 240, false).pose.root.yaw));
});

test('a tap uses the original left, right or two-paw impact and returns to listening', () => {
  for (const name of ['pawLeft', 'pawRight', 'pawBoth'] as const) {
    const cat = createInteractiveCat(true);
    const before = cat.advance(0, 720, true, false);
    cat.react(name);
    const hit = cat.advance(
      0.09 + (name === 'pawBoth' ? 0.52 : 0.42) * 0.4,
      720,
      true,
      false,
    );
    assert.equal(hit.offset, before.offset);
    assert.equal(hit.pose.fx.impactL > 0.99, name !== 'pawRight');
    assert.equal(hit.pose.fx.impactR > 0.99, name !== 'pawLeft');
    assert.deepEqual(cat.advance(1, 720, true, false), before);
  }
});

test('petting needs alternating strokes across the head and locks out stray clicks', () => {
  const cat = createInteractiveCat(false);
  const start = cat.advance(0, 720, false, false);
  for (const x of [-0.6, 0.7, -0.7]) assert.equal(cat.look(x, 0.9, 50), false);
  assert.equal(cat.look(-0.5, -0.4, 100), false);
  assert.equal(cat.look(0.5, -0.4, 1000), false);
  assert.equal(cat.look(0.1, -0.4, 1060), false);
  assert.equal(cat.look(-0.6, -0.4, 1200), false);
  assert.equal(cat.look(0.6, -0.4, 1400), true);
  cat.leave();
  cat.react('pawBoth');
  const spin = cat.advance(1.5, 720, false, false);
  assert.equal(spin.pose.fx.hearts, 1);
  assert.equal(spin.pose.eyes.happy, 1);
  assert.equal(spin.offset, start.offset);
  assert.deepEqual(cat.advance(2, 720, false, false), start);
  assert.ok(cat.advance(0.05, 720, false, false).offset < start.offset);
});

test('the cat follows the pointer, releases its gaze and respects reduced motion', () => {
  const cat = createInteractiveCat(true);
  cat.look(0.8, -0.4, 1);
  const watching = cat.advance(0.3, 720, true, false);
  assert.ok(watching.pose.eyes.lookX > 0.7);
  cat.leave();
  assert.equal(cat.advance(0.6, 720, true, false).pose.eyes.lookX, 0);
  cat.react('purr360');
  assert.deepEqual(cat.advance(1, 720, true, true), createCatMotion(true)(0, 720, true));
});
