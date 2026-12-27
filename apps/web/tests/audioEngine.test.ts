import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DualDeckAudioEngine } from '../src/lib/audioEngine';

// No media or network. Tests control the order in which play() settles.
class TestAudio extends EventTarget {
  src = '';
  volume = 1;
  paused = true;
  attempts: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
  play() {
    this.paused = false;
    return new Promise<void>((resolve, reject) => this.attempts.push({ resolve, reject }));
  }
  pause() { this.paused = true; }
  load() {}
  getAttribute() { return this.src; }
  removeAttribute() { this.src = ''; }
}

function setup(t: TestContext) {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const win = {
    setTimeout, clearTimeout,
    requestAnimationFrame(cb: FrameRequestCallback) { frames.set(++id, cb); return id; },
    cancelAnimationFrame(frame: number) { frames.delete(frame); },
  };
  Object.assign(globalThis, { window: win, document: { createElement: () => new TestAudio() } });
  const onError = t.mock.fn();
  const engine = new DualDeckAudioEngine({
    onError, onTimeUpdate() {}, onLoadedMetadata() {}, onEnded() {}, onCrossfadeTrigger() {},
  });
  t.after(() => {
    engine.dispose();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });
  return { engine, frames, onError, audio: () => engine.activeElement as unknown as TestAudio };
}

test('late play completion cannot stop a newer request on the same element', async (t) => {
  const { engine, audio } = setup(t);
  const first = assert.rejects(engine.loadAndPlay('/first'), { name: 'AbortError' });
  const old = audio().attempts[0];
  const second = engine.loadAndPlay('/second');
  audio().attempts[1].resolve();
  await second;
  old.resolve();
  await first;
  assert.equal(audio().src, '/second');
  assert.equal(audio().paused, false);
});

test('stop immediately cancels a pending load, including when timeouts are disabled', async (t) => {
  const { engine } = setup(t);
  const pending = engine.loadAndPlay('/pending', { loadTimeoutMs: 0 });
  engine.stop();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(engine.hasActiveSrc, false);
});

test('an error event and a play rejection represent one startup failure', async (t) => {
  const { engine, audio, onError } = setup(t);
  const pending = engine.loadAndPlay('/test');
  audio().dispatchEvent(new Event('error'));
  audio().attempts[0].reject(new Error('failed'));
  await assert.rejects(pending, /加载失败/);
  assert.equal(onError.mock.callCount(), 0);
});

test('a stalled load times out and releases the active source', async (t) => {
  const { engine } = setup(t);
  await assert.rejects(engine.loadAndPlay('/stalled', { loadTimeoutMs: 5 }), /超时/);
  assert.equal(engine.hasActiveSrc, false);
});

test('reusing a fading element clears the old stop callback', async (t) => {
  const { engine, audio, frames } = setup(t);
  const first = engine.loadAndPlay('/first');
  audio().attempts[0].resolve();
  await first;
  engine.stop(0.3);
  assert.equal(frames.size, 1);
  const second = engine.loadAndPlay('/second');
  audio().attempts[1].resolve();
  await second;
  assert.equal(frames.size, 0);
});
