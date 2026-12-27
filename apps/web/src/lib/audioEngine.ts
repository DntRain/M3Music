import { tr } from './i18n';
import { isSameOriginAudioUrl } from './playback';

export interface DualDeckCallbacks {
  onTimeUpdate: (currentTimeSec: number, durationSec: number) => void;
  onLoadedMetadata: (durationSec: number) => void;
  onEnded: () => void;
  onError: (mediaError: MediaError | null) => void;
  onCrossfadeTrigger: () => void;
}

type DeckSlot = 'A' | 'B' | 'cors';

interface ManagedDeck {
  slot: DeckSlot;
  el: HTMLAudioElement;
  gainNode: GainNode | null;
  sourceNode: MediaElementAudioSourceNode | null;
  fadeTimer: number | null;
  rampFrame: number | null;
}

/**
 * Dual-deck HTML5 + Web Audio playback engine providing:
 * - True overlapping equal-power crossfade between same-origin tracks
 * - Real-time musical loudness normalization (compressor + makeup + safety limiter)
 * - Smooth anti-click pause/resume micro-ramps
 * - Safe automatic bypass to untainted plain <audio> for cross-origin preview URLs
 */
export class DualDeckAudioEngine {
  private ctx: AudioContext | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private masterGain: GainNode | null = null;

  private decks: Record<DeckSlot, ManagedDeck>;
  private activeSlot: DeckSlot = 'A';
  private callbacks: DualDeckCallbacks;

  private masterVolume = 0.85;
  private loudnessNormalize = true;
  private crossfadeSec = 2.5;
  private playSeq = 0;
  private crossfadeFiredForSeq = -1;
  private pauseTimer: number | null = null;
  private rejectPendingLoad: ((error: Error) => void) | null = null;

  private cancelPendingLoad() {
    this.rejectPendingLoad?.(new DOMException('Playback superseded', 'AbortError'));
  }

  constructor(callbacks: DualDeckCallbacks) {
    this.callbacks = callbacks;
    this.decks = {
      A: this.createDeck('A', true),
      B: this.createDeck('B', true),
      cors: this.createDeck('cors', false),
    };
  }

  private createDeck(slot: DeckSlot, withCorsAttr: boolean): ManagedDeck {
    const el = document.createElement('audio');
    el.preload = 'auto';
    if (withCorsAttr) {
      el.crossOrigin = 'anonymous';
    }

    el.addEventListener('timeupdate', () => {
      if (this.activeSlot !== slot) return;
      const cur = el.currentTime;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      this.callbacks.onTimeUpdate(cur, dur);

      if (
        this.crossfadeSec > 0 &&
        dur > Math.max(18, this.crossfadeSec * 2 + 4) &&
        !el.paused &&
        this.crossfadeFiredForSeq !== this.playSeq
      ) {
        const remaining = dur - cur;
        if (remaining > 0.15 && remaining <= this.crossfadeSec) {
          this.crossfadeFiredForSeq = this.playSeq;
          this.callbacks.onCrossfadeTrigger();
        }
      }
    });

    el.addEventListener('loadedmetadata', () => {
      if (this.activeSlot !== slot) return;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.callbacks.onLoadedMetadata(el.duration);
      }
    });

    el.addEventListener('ended', () => {
      if (this.activeSlot !== slot) return;
      this.callbacks.onEnded();
    });

    el.addEventListener('error', () => {
      if (this.activeSlot !== slot) return;
      if (!el.getAttribute('src')) return;
      // A single failure may emit an error event AND reject play().
      if (this.rejectPendingLoad) {
        this.rejectPendingLoad(new Error(el.error?.message || tr('音频加载失败')));
      } else {
        this.callbacks.onError(el.error);
      }
    });

    return {
      slot,
      el,
      gainNode: null,
      sourceNode: null,
      fadeTimer: null,
      rampFrame: null,
    };
  }

  private ensureWebAudioGraph(): boolean {
    if (this.ctx) return true;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      const preBusGain = ctx.createGain();
      preBusGain.gain.value = 1;

      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();

      // Musical loudness leveler: brings quieter tracks up & tames loud peaks
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -20;
      compressor.knee.value = 20;
      compressor.ratio.value = 4.2;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.24;

      const makeupGain = ctx.createGain();
      makeupGain.gain.value = 1.32;

      // Transparent brickwall safety limiter to prevent clipping
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 3;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.masterVolume;

      // Parallel dry / normalized routing
      preBusGain.connect(dryGain);
      dryGain.connect(masterGain);

      preBusGain.connect(wetGain);
      wetGain.connect(compressor);
      compressor.connect(makeupGain);
      makeupGain.connect(limiter);
      limiter.connect(masterGain);

      masterGain.connect(ctx.destination);

      dryGain.gain.value = this.loudnessNormalize ? 0 : 1;
      wetGain.gain.value = this.loudnessNormalize ? 1 : 0;

      // Wire Deck A & Deck B into preBusGain
      for (const slot of ['A', 'B'] as const) {
        const deck = this.decks[slot];
        const src = ctx.createMediaElementSource(deck.el);
        const gain = ctx.createGain();
        gain.gain.value = 1;
        src.connect(gain);
        gain.connect(preBusGain);
        deck.sourceNode = src;
        deck.gainNode = gain;
      }

      this.ctx = ctx;
      this.dryGain = dryGain;
      this.wetGain = wetGain;
      this.masterGain = masterGain;
      return true;
    } catch {
      return false;
    }
  }

  private clearDeckFadeTimer(deck: ManagedDeck) {
    if (deck.rampFrame !== null) {
      window.cancelAnimationFrame(deck.rampFrame);
      deck.rampFrame = null;
    }
    if (deck.fadeTimer !== null) {
      window.clearTimeout(deck.fadeTimer);
      deck.fadeTimer = null;
    }
  }

  private hardStopDeck(deck: ManagedDeck) {
    this.clearDeckFadeTimer(deck);
    deck.el.pause();
    deck.el.removeAttribute('src');
    deck.el.load();
    if (deck.gainNode && this.ctx) {
      const now = this.ctx.currentTime;
      deck.gainNode.gain.cancelScheduledValues(now);
      deck.gainNode.gain.setValueAtTime(1, now);
    }
  }

  private fadeOutAndStopDeck(deck: ManagedDeck, durationSec: number) {
    this.clearDeckFadeTimer(deck);
    if (deck.el.paused || !deck.el.getAttribute('src') || durationSec <= 0.05) {
      this.hardStopDeck(deck);
      return;
    }

    if (deck.slot !== 'cors' && deck.gainNode && this.ctx) {
      const now = this.ctx.currentTime;
      const currentGain = Math.max(0.0001, deck.gainNode.gain.value);
      deck.gainNode.gain.cancelScheduledValues(now);
      deck.gainNode.gain.setValueAtTime(currentGain, now);
      deck.gainNode.gain.linearRampToValueAtTime(0.0001, now + durationSec);
      deck.fadeTimer = window.setTimeout(() => {
        deck.fadeTimer = null;
        this.hardStopDeck(deck);
      }, Math.round(durationSec * 1000) + 80);
      return;
    }

    // Plain <audio> fallback ramp for cross-origin streams
    const startVol = deck.el.volume;
    const startMs = performance.now();
    const durMs = durationSec * 1000;
    const step = (nowMs: number) => {
      const t = Math.min(1, (nowMs - startMs) / durMs);
      deck.el.volume = Math.max(0, startVol * (1 - t));
      if (t < 1 && !deck.el.paused) {
        deck.rampFrame = window.requestAnimationFrame(step);
      } else {
        this.hardStopDeck(deck);
      }
    };
    deck.rampFrame = window.requestAnimationFrame(step);
  }

  public setVolume(vol: number) {
    const clamped = Math.min(1, Math.max(0, vol));
    this.masterVolume = clamped;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(clamped, now, 0.015);
    } else {
      this.decks.A.el.volume = clamped;
      this.decks.B.el.volume = clamped;
    }
    this.decks.cors.el.volume = clamped;
  }

  public setLoudnessNormalize(enabled: boolean) {
    this.loudnessNormalize = enabled;
    if (this.ctx && this.dryGain && this.wetGain) {
      const now = this.ctx.currentTime;
      this.dryGain.gain.cancelScheduledValues(now);
      this.wetGain.gain.cancelScheduledValues(now);
      this.dryGain.gain.setTargetAtTime(enabled ? 0 : 1, now, 0.04);
      this.wetGain.gain.setTargetAtTime(enabled ? 1 : 0, now, 0.04);
    }
  }

  public setCrossfadeSec(sec: number) {
    this.crossfadeSec = Math.max(0, Math.min(10, sec));
  }

  public get activeElement(): HTMLAudioElement {
    return this.decks[this.activeSlot].el;
  }

  public get hasActiveSrc(): boolean {
    return Boolean(this.decks[this.activeSlot].el.getAttribute('src'));
  }

  public get isPaused(): boolean {
    return this.decks[this.activeSlot].el.paused;
  }

  public async loadAndPlay(
    url: string,
    opts: {
      resumeMs?: number;
      fadeDurationSec?: number;
      loadTimeoutMs?: number;
    } = {},
  ): Promise<void> {
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }

    this.cancelPendingLoad();
    const seq = ++this.playSeq;
    this.crossfadeFiredForSeq = -1;

    const useWebAudio = isSameOriginAudioUrl(url) && this.ensureWebAudioGraph();
    if (useWebAudio && this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
      if (seq !== this.playSeq) throw new DOMException('Playback superseded', 'AbortError');
    }

    const prevSlot = this.activeSlot;
    const prevDeck = this.decks[prevSlot];
    const prevWasPlaying =
      !prevDeck.el.paused && Boolean(prevDeck.el.getAttribute('src'));

    let nextSlot: DeckSlot;
    if (!useWebAudio) {
      nextSlot = 'cors';
    } else {
      nextSlot = prevSlot === 'A' ? 'B' : 'A';
    }

    const fadeSec =
      prevWasPlaying && (opts.fadeDurationSec ?? 0) > 0.05
        ? Math.min(opts.fadeDurationSec ?? 0, 8)
        : 0;

    // Fade out outgoing deck if switching decks; otherwise stop cleanly
    if (prevSlot !== nextSlot) {
      this.fadeOutAndStopDeck(prevDeck, fadeSec);
      // Ensure the third unused slot is stopped
      for (const s of ['A', 'B', 'cors'] as const) {
        if (s !== prevSlot && s !== nextSlot) {
          this.hardStopDeck(this.decks[s]);
        }
      }
    } else {
      this.hardStopDeck(prevDeck);
    }

    this.activeSlot = nextSlot;
    const deck = this.decks[nextSlot];
    this.clearDeckFadeTimer(deck);

    const resumeSec = Math.max(0, (opts.resumeMs ?? 0) / 1000);
    deck.el.src = url;

    if (nextSlot !== 'cors' && deck.gainNode && this.ctx) {
      deck.el.volume = 1;
      const now = this.ctx.currentTime;
      deck.gainNode.gain.cancelScheduledValues(now);
      const startGain = fadeSec > 0 ? 0.0001 : 0.001;
      deck.gainNode.gain.setValueAtTime(startGain, now);
    } else {
      deck.el.volume = fadeSec > 0 ? 0 : this.masterVolume;
    }

    if (resumeSec > 0) {
      const applySeek = () => {
        if (this.playSeq !== seq) return;
        try {
          deck.el.currentTime = resumeSec;
        } catch {
          // ignore if not yet seekable
        }
      };
      if (deck.el.readyState >= 1) {
        applySeek();
      } else {
        deck.el.addEventListener('loadedmetadata', applySeek, { once: true });
      }
    }

    const loadTimeoutMs = opts.loadTimeoutMs ?? 6500;
    await new Promise<void>((resolve, reject) => {
      let timer: number | undefined;
      const finish = (error?: Error) => {
        if (this.rejectPendingLoad !== fail) return;
        this.rejectPendingLoad = null;
        if (timer !== undefined) window.clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const fail = (error: Error) => finish(error);
      this.rejectPendingLoad = fail;
      if (loadTimeoutMs > 0) {
        timer = window.setTimeout(() => {
          fail(new Error(tr('音频流加载超时')));
          this.hardStopDeck(deck);
        }, loadTimeoutMs);
      }
      try {
        deck.el.play().then(() => finish(), fail);
      } catch (err) {
        fail(err instanceof Error ? err : new Error(tr('音频加载失败')));
      }
    });

    // A newer request can already own the same element.
    if (seq !== this.playSeq) throw new DOMException('Playback superseded', 'AbortError');

    // Ramp incoming deck up smoothly
    if (nextSlot !== 'cors' && deck.gainNode && this.ctx) {
      const now = this.ctx.currentTime;
      const rampSec = fadeSec > 0 ? fadeSec : 0.03;
      deck.gainNode.gain.cancelScheduledValues(now);
      deck.gainNode.gain.setValueAtTime(
        Math.max(0.0001, deck.gainNode.gain.value),
        now,
      );
      deck.gainNode.gain.linearRampToValueAtTime(1, now + rampSec);
    } else if (fadeSec > 0) {
      const startMs = performance.now();
      const durMs = fadeSec * 1000;
      const step = (nowMs: number) => {
        if (this.playSeq !== seq || this.activeSlot !== nextSlot) return;
        const t = Math.min(1, (nowMs - startMs) / durMs);
        deck.el.volume = this.masterVolume * t;
        if (t < 1 && !deck.el.paused) {
          deck.rampFrame = window.requestAnimationFrame(step);
        }
      };
      deck.rampFrame = window.requestAnimationFrame(step);
    } else {
      deck.el.volume = this.masterVolume;
    }
  }

  public async resume(): Promise<void> {
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    const deck = this.decks[this.activeSlot];
    if (!deck.el.getAttribute('src')) return;
    if (deck.slot !== 'cors' && this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (deck.slot !== 'cors' && deck.gainNode && this.ctx) {
      const now = this.ctx.currentTime;
      deck.gainNode.gain.cancelScheduledValues(now);
      deck.gainNode.gain.setValueAtTime(0.0001, now);
      await deck.el.play();
      const t = this.ctx.currentTime;
      deck.gainNode.gain.linearRampToValueAtTime(1, t + 0.075);
    } else {
      deck.el.volume = this.masterVolume;
      await deck.el.play();
    }
  }

  public pause() {
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    const deck = this.decks[this.activeSlot];
    if (deck.el.paused) return;
    if (deck.slot !== 'cors' && deck.gainNode && this.ctx) {
      const now = this.ctx.currentTime;
      deck.gainNode.gain.cancelScheduledValues(now);
      deck.gainNode.gain.setValueAtTime(
        Math.max(0.0001, deck.gainNode.gain.value),
        now,
      );
      deck.gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.07);
      this.pauseTimer = window.setTimeout(() => {
        this.pauseTimer = null;
        deck.el.pause();
        if (deck.gainNode && this.ctx) {
          deck.gainNode.gain.setValueAtTime(1, this.ctx.currentTime);
        }
      }, 75);
    } else {
      deck.el.pause();
    }
  }

  public seek(sec: number) {
    const deck = this.decks[this.activeSlot];
    if (!deck.el.getAttribute('src')) return;
    // Allow crossfade to re-arm if user seeks back before crossfade window
    const dur = Number.isFinite(deck.el.duration) ? deck.el.duration : 0;
    if (dur > 0 && dur - sec > this.crossfadeSec + 1) {
      this.crossfadeFiredForSeq = -1;
    }
    try {
      deck.el.currentTime = Math.max(0, sec);
    } catch {
      // ignore invalid seek state
    }
  }

  public stop(fadeOutSec = 0) {
    this.cancelPendingLoad();
    this.playSeq++;
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    for (const slot of ['A', 'B', 'cors'] as const) {
      const deck = this.decks[slot];
      if (fadeOutSec > 0.05 && slot === this.activeSlot) {
        this.fadeOutAndStopDeck(deck, fadeOutSec);
      } else {
        this.hardStopDeck(deck);
      }
    }
  }

  public dispose() {
    this.stop(0);
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.dryGain = null;
    this.wetGain = null;
    this.masterGain = null;
  }
}
