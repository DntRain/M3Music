import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  cyclePlayMode as cyclePlayModeValue,
  insertPlayNext,
  moveInQueue,
  PLAY_MODE_ORDER,
  pickNextQueueIndex,
  pickPrevQueueIndex,
  removeFromQueue,
  type CanonicalTrack,
  type PlayMode,
  type ProviderId,
  type SourceVariant,
} from '@m3/shared';
import { api, proxyImageUrl } from '../lib/api';
import { DualDeckAudioEngine } from '../lib/audioEngine';
import {
  isLikelyVipPreviewClip,
  loadAudioSettings,
  pickNextFallbackVariant,
  PROVIDER_SHORT_NAME,
  saveAudioSettings,
  variantAttemptKey,
  type AudioSettings,
} from '../lib/playback';

interface YTPlayerInstance {
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (vol: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
}

interface MusicKitInstance {
  musicUserToken?: string;
  volume: number;
  currentPlaybackTime?: number;
  currentPlaybackDuration?: number;
  isPlaying?: boolean;
  setQueue: (opts: { song: string }) => Promise<void>;
  play: () => Promise<void>;
  pause: () => void;
  stop: () => Promise<void> | void;
  seekToTime: (seconds: number) => Promise<void>;
  addEventListener: (event: string, cb: (ev: unknown) => void) => void;
  removeEventListener: (event: string, cb: (ev: unknown) => void) => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          height?: string | number;
          width?: string | number;
          videoId?: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number }) => void;
            onError?: (e: { data: number }) => void;
          };
        },
      ) => YTPlayerInstance;
    };
    onYouTubeIframeAPIReady?: () => void;
    MusicKit?: {
      configure: (opts: {
        developerToken: string;
        app: { name: string; build: string };
      }) => Promise<MusicKitInstance> | MusicKitInstance;
      getInstance: () => MusicKitInstance;
    };
  }
}

let ytApiPromise: Promise<NonNullable<Window['YT']>> | null = null;
let musicKitPromise: Promise<NonNullable<Window['MusicKit']>> | null = null;

function ensureYouTubeApi(): Promise<NonNullable<Window['YT']>> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      if (window.YT) resolve(window.YT);
      else reject(new Error('YT API failed to initialize'));
    };

    const existing = document.querySelector(
      'script[src*="youtube.com/iframe_api"]',
    );
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => reject(new Error('Failed to load YouTube IFrame API'));
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

function ensureMusicKit(): Promise<NonNullable<Window['MusicKit']>> {
  if (window.MusicKit) return Promise.resolve(window.MusicKit);
  if (musicKitPromise) return musicKitPromise;

  musicKitPromise = new Promise((resolve, reject) => {
    const onLoaded = () => {
      if (window.MusicKit) resolve(window.MusicKit);
      else reject(new Error('MusicKit JS failed to initialize'));
    };
    const existing = document.querySelector(
      'script[src*="js-cdn.music.apple.com/musickit/v3/musickit.js"]',
    );
    if (existing) {
      document.addEventListener('musickitloaded', onLoaded, { once: true });
      return;
    }
    document.addEventListener('musickitloaded', onLoaded, { once: true });
    const tag = document.createElement('script');
    tag.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
    tag.async = true;
    tag.onerror = () => reject(new Error('Failed to load MusicKit JS'));
    document.head.appendChild(tag);
  });

  return musicKitPromise;
}

function pickBestPlayableVariant(
  track: CanonicalTrack,
  preferredProvider?: ProviderId,
): SourceVariant | undefined {
  if (preferredProvider) {
    const exact = track.sources.find((s) => s.provider === preferredProvider);
    if (exact) return exact;
  }
  const order: Array<SourceVariant['playbackKind']> = [
    'local',
    'direct',
    'musickit',
    'youtube',
    'preview',
    'external',
  ];
  for (const kind of order) {
    const match = track.sources.find((s) => s.playbackKind === kind);
    if (match) return match;
  }
  return track.sources[0];
}

function formatYouTubeIFrameError(code: number | null): string {
  if (code === 153) {
    return 'YouTube 嵌入受限 (153)，请刷新或外部打开';
  }
  if (code === 101 || code === 150) {
    return `YouTube 嵌入/版权受限 (${code})，请配置 Cookie 或外部打开`;
  }
  return `YouTube 暂不可用 (${code ?? '未知'})，请配置 Cookie 或外部打开`;
}

function resolveAudioUrl(variant: SourceVariant): string | undefined {
  if (variant.playbackKind === 'local' || variant.playbackKind === 'direct') {
    return variant.streamUrl;
  }
  if (variant.playbackKind === 'preview') {
    return variant.previewUrl;
  }
  return undefined;
}

function isHtmlAudioKind(kind: SourceVariant['playbackKind']): boolean {
  return kind === 'local' || kind === 'direct' || kind === 'preview';
}

const LOGIN_CAPABLE = new Set<ProviderId>([
  'qqmusic',
  'bilibili',
  'ytmusic',
  'apple',
]);

const PLAYER_STORAGE_KEY = 'm3-player-state-v1';

interface PersistedPlayerState {
  volume: number;
  muted: boolean;
  playMode: PlayMode;
  queue: CanonicalTrack[];
  queueIndex: number;
  activeTrack: CanonicalTrack | null;
  activeVariantProvider?: ProviderId;
  currentTimeMs: number;
  durationMs: number;
}

function isValidTrackLike(val: unknown): val is CanonicalTrack {
  return Boolean(
    val &&
      typeof val === 'object' &&
      typeof (val as CanonicalTrack).canonicalId === 'string' &&
      Array.isArray((val as CanonicalTrack).sources) &&
      (val as CanonicalTrack).sources.length > 0,
  );
}

function loadPersistedPlayerState(): PersistedPlayerState {
  const defaults: PersistedPlayerState = {
    volume: 0.85,
    muted: false,
    playMode: 'order',
    queue: [],
    queueIndex: -1,
    activeTrack: null,
    currentTimeMs: 0,
    durationMs: 0,
  };
  try {
    const raw = localStorage.getItem(PLAYER_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;
    const volume =
      typeof parsed.volume === 'number' &&
      Number.isFinite(parsed.volume) &&
      parsed.volume >= 0 &&
      parsed.volume <= 1
        ? parsed.volume
        : defaults.volume;
    const muted = typeof parsed.muted === 'boolean' ? parsed.muted : false;
    const playMode = PLAY_MODE_ORDER.includes(parsed.playMode as PlayMode)
      ? (parsed.playMode as PlayMode)
      : 'order';
    const queue = Array.isArray(parsed.queue)
      ? parsed.queue.filter(isValidTrackLike).slice(0, 100)
      : [];
    const activeTrack = isValidTrackLike(parsed.activeTrack)
      ? parsed.activeTrack
      : null;
    let queueIndex =
      typeof parsed.queueIndex === 'number' &&
      Number.isInteger(parsed.queueIndex) &&
      parsed.queueIndex >= -1 &&
      parsed.queueIndex < queue.length
        ? parsed.queueIndex
        : -1;
    if (queueIndex === -1 && activeTrack) {
      queueIndex = queue.findIndex(
        (t) => t.canonicalId === activeTrack.canonicalId,
      );
    }
    const activeVariantProvider =
      typeof parsed.activeVariantProvider === 'string'
        ? parsed.activeVariantProvider
        : undefined;
    const currentTimeMs =
      typeof parsed.currentTimeMs === 'number' &&
      Number.isFinite(parsed.currentTimeMs) &&
      parsed.currentTimeMs >= 0
        ? parsed.currentTimeMs
        : 0;
    const durationMs =
      typeof parsed.durationMs === 'number' &&
      Number.isFinite(parsed.durationMs) &&
      parsed.durationMs >= 0
        ? parsed.durationMs
        : activeTrack?.durationMs ?? 0;
    return {
      volume,
      muted,
      playMode,
      queue,
      queueIndex,
      activeTrack,
      activeVariantProvider,
      currentTimeMs,
      durationMs,
    };
  } catch {
    return defaults;
  }
}

export interface PlayerContextValue {
  activeTrack: CanonicalTrack | null;
  activeVariant: SourceVariant | null;
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  playMode: PlayMode;
  queue: CanonicalTrack[];
  queueIndex: number;
  showVideoDrawer: boolean;
  playbackNotice: string | null;
  playbackNoticeNeedsLogin: boolean;
  noticeProvider: ProviderId | null;
  audioSettings: AudioSettings;
  updateAudioSettings: (patch: Partial<AudioSettings>) => void;
  setShowVideoDrawer: React.Dispatch<React.SetStateAction<boolean>>;
  clearNotice: () => void;
  playTrack: (
    track: CanonicalTrack,
    preferredProvider?: ProviderId,
    newQueue?: CanonicalTrack[],
  ) => void;
  switchSource: (provider: ProviderId) => void;
  togglePlay: () => void;
  seekTo: (ms: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  setPlayMode: (mode: PlayMode) => void;
  cyclePlayMode: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  enqueueTrack: (track: CanonicalTrack) => void;
  playNextTrack: (track: CanonicalTrack) => void;
  removeQueueItem: (index: number) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;
  updateActiveTrack: (track: CanonicalTrack) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const initialRef = useRef<PersistedPlayerState | null>(null);
  if (!initialRef.current) {
    initialRef.current = loadPersistedPlayerState();
  }
  const initial = initialRef.current;

  const [activeTrack, setActiveTrack] = useState<CanonicalTrack | null>(
    initial.activeTrack,
  );
  const [activeVariant, setActiveVariant] = useState<SourceVariant | null>(() =>
    initial.activeTrack
      ? pickBestPlayableVariant(
          initial.activeTrack,
          initial.activeVariantProvider,
        ) ?? null
      : null,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(initial.currentTimeMs);
  const [durationMs, setDurationMs] = useState(initial.durationMs);
  const [volume, setVolumeState] = useState(initial.volume);
  const [muted, setMuted] = useState(initial.muted);
  const [playMode, setPlayModeState] = useState<PlayMode>(initial.playMode);
  const [queue, setQueue] = useState<CanonicalTrack[]>(initial.queue);
  const [queueIndex, setQueueIndex] = useState(initial.queueIndex);
  const [showVideoDrawer, setShowVideoDrawer] = useState(false);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [playbackNoticeNeedsLogin, setPlaybackNoticeNeedsLogin] =
    useState(false);
  const [noticeProvider, setNoticeProvider] = useState<ProviderId | null>(null);
  const [audioSettings, setAudioSettings] =
    useState<AudioSettings>(loadAudioSettings);

  const audioEngineRef = useRef<DualDeckAudioEngine | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const ytLastErrorCodeRef = useRef<number | null>(null);
  const mkInstanceRef = useRef<MusicKitInstance | null>(null);
  const activeEngineRef = useRef<'none' | 'audio' | 'youtube' | 'musickit'>(
    'none',
  );

  // Per-track failed variant ledger for loop-free cross-source Auto-Failover
  const failedAttemptsRef = useRef<Set<string>>(new Set());
  const noticeTimerRef = useRef<number | null>(null);

  const activeTrackRef = useRef<CanonicalTrack | null>(activeTrack);
  const activeVariantRef = useRef<SourceVariant | null>(activeVariant);
  const isPlayingRef = useRef(isPlaying);
  const currentTimeMsRef = useRef(currentTimeMs);
  const durationMsRef = useRef(durationMs);
  const queueRef = useRef<CanonicalTrack[]>(queue);
  const queueIndexRef = useRef(queueIndex);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const playModeRef = useRef<PlayMode>(playMode);
  const audioSettingsRef = useRef<AudioSettings>(audioSettings);
  const shuffleHistoryRef = useRef<number[]>([]);
  const lastSavedProgressAtRef = useRef(0);
  const lastMediaPosSyncAtRef = useRef(0);
  const lastDesktopPosSyncAtRef = useRef(0);

  const handleTrackEndedRef = useRef<() => void>(() => {});
  const handleCrossfadeTriggerRef = useRef<() => void>(() => {});
  const handleAudioErrorRef = useRef<() => void>(() => {});
  const handleAudioMetadataRef = useRef<(durSec: number) => void>(() => {});
  const togglePlayRef = useRef<() => void>(() => {});
  const nextTrackRef = useRef<() => void>(() => {});
  const prevTrackRef = useRef<() => void>(() => {});
  const seekToRef = useRef<(ms: number) => void>(() => {});
  const setVolumeRef = useRef<(vol: number) => void>(() => {});
  const setPlayModeRef = useRef<(mode: PlayMode) => void>(() => {});
  const toggleMuteRef = useRef<() => void>(() => {});
  const stopPlaybackRef = useRef<() => void>(() => {});

  activeTrackRef.current = activeTrack;
  activeVariantRef.current = activeVariant;
  isPlayingRef.current = isPlaying;
  currentTimeMsRef.current = currentTimeMs;
  durationMsRef.current = durationMs;
  queueRef.current = queue;
  queueIndexRef.current = queueIndex;
  volumeRef.current = volume;
  mutedRef.current = muted;
  playModeRef.current = playMode;
  audioSettingsRef.current = audioSettings;

  const effectiveVolume = useCallback(
    (vol = volumeRef.current, isMuted = mutedRef.current) =>
      isMuted ? 0 : Math.min(1, Math.max(0, vol)),
    [],
  );

  // Initialize DualDeckAudioEngine once on mount
  useEffect(() => {
    const engine = new DualDeckAudioEngine({
      onTimeUpdate: (curSec) => {
        if (activeEngineRef.current !== 'audio') return;
        const ms = Math.round(curSec * 1000);
        currentTimeMsRef.current = ms;
        setCurrentTimeMs(ms);
      },
      onLoadedMetadata: (durSec) => {
        if (activeEngineRef.current !== 'audio') return;
        handleAudioMetadataRef.current(durSec);
      },
      onEnded: () => {
        if (activeEngineRef.current !== 'audio') return;
        handleTrackEndedRef.current();
      },
      onError: () => {
        if (activeEngineRef.current !== 'audio') return;
        handleAudioErrorRef.current();
      },
      onCrossfadeTrigger: () => {
        if (activeEngineRef.current !== 'audio') return;
        handleCrossfadeTriggerRef.current();
      },
    });
    engine.setVolume(effectiveVolume(volumeRef.current, mutedRef.current));
    engine.setLoudnessNormalize(audioSettingsRef.current.loudnessNormalize);
    engine.setCrossfadeSec(audioSettingsRef.current.crossfadeSec);
    audioEngineRef.current = engine;

    return () => {
      engine.dispose();
      audioEngineRef.current = null;
    };
  }, [effectiveVolume]);

  // Sync audio settings live into engine & Electron MPRIS
  const updateAudioSettings = useCallback((patch: Partial<AudioSettings>) => {
    setAudioSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAudioSettings(next);
      audioSettingsRef.current = next;
      audioEngineRef.current?.setLoudnessNormalize(next.loudnessNormalize);
      audioEngineRef.current?.setCrossfadeSec(next.crossfadeSec);
      window.m3Desktop?.setMprisEnabled?.(next.mprisEnabled);
      return next;
    });
  }, []);

  useEffect(() => {
    window.m3Desktop?.setMprisEnabled?.(audioSettings.mprisEnabled);
  }, [audioSettings.mprisEnabled]);

  const applyEngineVolume = useCallback(
    (vol: number, isMuted: boolean) => {
      const eff = effectiveVolume(vol, isMuted);
      audioEngineRef.current?.setVolume(eff);
      if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.setVolume(Math.round(eff * 100));
      }
      if (mkInstanceRef.current) {
        mkInstanceRef.current.volume = eff;
      }
    },
    [effectiveVolume],
  );

  const stopAudioEngine = useCallback((fadeOutSec = 0) => {
    audioEngineRef.current?.stop(fadeOutSec);
  }, []);

  const stopYouTubeEngine = useCallback(() => {
    try {
      ytPlayerRef.current?.stopVideo();
    } catch {
      // ignore if player not ready
    }
  }, []);

  const stopMusicKitEngine = useCallback(() => {
    try {
      void mkInstanceRef.current?.stop();
    } catch {
      // ignore
    }
  }, []);

  const setNotice = useCallback(
    (
      msg: string | null,
      opts?: {
        needsLogin?: boolean;
        provider?: ProviderId | null;
        autoClearMs?: number;
      },
    ) => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      setPlaybackNotice(msg);
      setPlaybackNoticeNeedsLogin(Boolean(opts?.needsLogin));
      setNoticeProvider(opts?.provider ?? null);
      if (msg && opts?.autoClearMs && opts.autoClearMs > 0) {
        noticeTimerRef.current = window.setTimeout(() => {
          noticeTimerRef.current = null;
          setPlaybackNotice(null);
          setPlaybackNoticeNeedsLogin(false);
          setNoticeProvider(null);
        }, opts.autoClearMs);
      }
    },
    [],
  );

  const reportYouTubeStreamFailure = useCallback(
    async (variant: SourceVariant) => {
      const iframeCode = ytLastErrorCodeRef.current;
      const suffix = iframeCode !== null ? ` (IFrame ${iframeCode})` : '';
      let msg = `YouTube 音频流不可用${suffix}，请配置 Cookie 或外部打开`;
      if (variant.streamUrl) {
        try {
          const r = await fetch(variant.streamUrl, {
            headers: { Range: 'bytes=0-1' },
          });
          const body = (await r.json().catch(() => null)) as {
            error?: string;
          } | null;
          if (body?.error) {
            msg = `${body.error}${suffix}`;
          }
        } catch {
          // keep fallback message
        }
      }
      if (
        activeVariantRef.current?.provider !== variant.provider ||
        activeVariantRef.current?.providerTrackId !== variant.providerTrackId
      ) {
        return;
      }
      setNotice(msg, { needsLogin: true, provider: 'ytmusic' });
    },
    [setNotice],
  );

  const startVariantPlaybackRef = useRef<
    (
      track: CanonicalTrack,
      variant: SourceVariant,
      opts?: {
        resumeMs?: number;
        recordHist?: boolean;
        preserveNotice?: boolean;
        resetFailover?: boolean;
        fadeDurationSec?: number;
      },
    ) => Promise<void>
  >(async () => {});

  const tryAutoFailover = useCallback(
    (
      track: CanonicalTrack | null | undefined,
      failedVariant: SourceVariant | null | undefined,
      reason: string,
      opts: {
        resumeMs?: number;
        excludeProvider?: ProviderId;
        preferFullLengthOnly?: boolean;
      } = {},
    ): boolean => {
      if (!audioSettingsRef.current.autoFailover) return false;
      if (!track || !failedVariant) return false;

      failedAttemptsRef.current.add(
        variantAttemptKey(track.canonicalId, failedVariant),
      );

      const nextVariant = pickNextFallbackVariant(
        track,
        failedAttemptsRef.current,
        {
          excludeProvider: opts.excludeProvider,
          preferFullLengthOnly: opts.preferFullLengthOnly,
        },
      );
      if (!nextVariant) return false;

      const fromName =
        PROVIDER_SHORT_NAME[failedVariant.provider] ?? failedVariant.provider;
      const toName =
        PROVIDER_SHORT_NAME[nextVariant.provider] ?? nextVariant.provider;
      const label =
        failedVariant.provider === nextVariant.provider
          ? `${fromName} ${reason}，已自动切换播放通道`
          : `${fromName} ${reason}，已自动切至 ${toName}`;

      setNotice(label, { autoClearMs: 4200 });
      const keepPos =
        nextVariant.playbackKind !== 'preview' &&
        failedVariant.playbackKind !== 'preview'
          ? opts.resumeMs ?? 0
          : 0;
      void startVariantPlaybackRef.current(track, nextVariant, {
        resumeMs: keepPos,
        recordHist: false,
        preserveNotice: true,
        resetFailover: false,
        fadeDurationSec: 0.25,
      });
      return true;
    },
    [setNotice],
  );

  const startVariantPlayback = useCallback(
    async (
      track: CanonicalTrack,
      variant: SourceVariant,
      opts: {
        resumeMs?: number;
        recordHist?: boolean;
        preserveNotice?: boolean;
        resetFailover?: boolean;
        fadeDurationSec?: number;
      } = {},
    ) => {
      const resumeMs = opts.resumeMs ?? 0;
      const recordHist = opts.recordHist ?? true;
      const preserveNotice = opts.preserveNotice ?? false;
      const resetFailover = opts.resetFailover ?? true;

      if (resetFailover) {
        failedAttemptsRef.current.clear();
      }
      failedAttemptsRef.current.add(
        variantAttemptKey(track.canonicalId, variant),
      );

      if (!preserveNotice) {
        ytLastErrorCodeRef.current = null;
        setNotice(null);
      }

      const defaultManualFade =
        isPlayingRef.current && audioSettingsRef.current.crossfadeSec > 0
          ? Math.min(audioSettingsRef.current.crossfadeSec, 1.2)
          : 0;
      const fadeSec =
        opts.fadeDurationSec !== undefined
          ? opts.fadeDurationSec
          : defaultManualFade;

      setActiveTrack(track);
      setActiveVariant(variant);
      activeTrackRef.current = track;
      activeVariantRef.current = variant;
      const nextDur = variant.durationMs ?? track.durationMs ?? 0;
      currentTimeMsRef.current = resumeMs;
      durationMsRef.current = nextDur;
      setCurrentTimeMs(resumeMs);
      setDurationMs(nextDur);

      if (recordHist) {
        api.recordHistory(track, variant.provider).catch(() => {});
      }

      if (variant.playbackKind === 'external') {
        if (tryAutoFailover(track, variant, '仅支持外链')) {
          return;
        }
        stopAudioEngine(0.15);
        stopYouTubeEngine();
        stopMusicKitEngine();
        activeEngineRef.current = 'none';
        setIsPlaying(false);
        const canLogin = LOGIN_CAPABLE.has(variant.provider);
        setNotice(
          canLogin
            ? `${PROVIDER_SHORT_NAME[variant.provider] ?? variant.provider} 需登录才可站内播放`
            : `${variant.provider} 仅支持外部打开`,
          { needsLogin: canLogin, provider: variant.provider },
        );
        return;
      }

      if (variant.playbackKind === 'musickit') {
        stopAudioEngine(Math.min(fadeSec, 0.8));
        stopYouTubeEngine();
        activeEngineRef.current = 'musickit';

        const handleMusicKitFailure = (reasonMsg: string) => {
          stopMusicKitEngine();
          if (
            activeVariantRef.current?.provider !== variant.provider ||
            activeVariantRef.current?.providerTrackId !==
              variant.providerTrackId
          ) {
            return;
          }
          // 1) Prefer auto-failover to another full-length platform before 30s preview!
          if (
            tryAutoFailover(track, variant, reasonMsg, {
              excludeProvider: 'apple',
              preferFullLengthOnly: true,
            })
          ) {
            return;
          }
          // 2) Fallback to Apple 30s preview
          if (variant.previewUrl) {
            setNotice(`${reasonMsg}，已切换 30s 试听`, {
              provider: 'apple',
              autoClearMs: 4200,
            });
            void startVariantPlaybackRef.current(
              track,
              { ...variant, playbackKind: 'preview' },
              {
                resumeMs: 0,
                recordHist: false,
                preserveNotice: true,
                resetFailover: false,
                fadeDurationSec: 0,
              },
            );
          } else if (!tryAutoFailover(track, variant, reasonMsg)) {
            activeEngineRef.current = 'none';
            setIsPlaying(false);
            setNotice('Apple Music 完整播放受 DRM 限制', {
              provider: 'apple',
            });
          }
        };

        try {
          const cfg = await api.getAppleMusicKitConfig();
          if (!cfg.configured || !cfg.developerToken || !cfg.mediaUserToken) {
            handleMusicKitFailure('未登录');
            return;
          }

          const mk = await ensureMusicKit();
          let instance: MusicKitInstance;
          try {
            instance = mk.getInstance();
          } catch {
            instance = await mk.configure({
              developerToken: cfg.developerToken,
              app: { name: 'M3', build: '0.1.0' },
            });
          }
          instance.musicUserToken = cfg.mediaUserToken;
          instance.volume = effectiveVolume();
          mkInstanceRef.current = instance;

          await instance.setQueue({ song: variant.providerTrackId });
          await instance.play();
          if (resumeMs > 0) {
            await instance.seekToTime(resumeMs / 1000).catch(() => {});
          }
          setIsPlaying(true);
        } catch {
          handleMusicKitFailure('DRM 受限');
        }
        return;
      }

      if (variant.playbackKind === 'youtube' && variant.videoId) {
        stopAudioEngine(Math.min(fadeSec, 0.8));
        stopMusicKitEngine();
        activeEngineRef.current = 'youtube';
        const videoId = variant.videoId;
        const startSec = Math.floor(resumeMs / 1000);

        try {
          const YT = await ensureYouTubeApi();
          if (
            activeVariantRef.current?.providerTrackId !==
              variant.providerTrackId ||
            activeVariantRef.current?.provider !== 'ytmusic'
          ) {
            return;
          }

          if (ytPlayerRef.current && ytReadyRef.current) {
            ytPlayerRef.current.setVolume(Math.round(effectiveVolume() * 100));
            ytPlayerRef.current.loadVideoById(videoId, startSec);
            setIsPlaying(true);
            return;
          }

          if (ytPlayerRef.current) {
            try {
              ytPlayerRef.current.destroy();
            } catch {
              // ignore stale player destroy errors
            }
            ytPlayerRef.current = null;
            ytReadyRef.current = false;
          }

          if (!ytContainerRef.current) return;
          ytContainerRef.current.innerHTML = '<div id="m3-yt-mount"></div>';
          const mountEl = ytContainerRef.current.querySelector('#m3-yt-mount');
          if (!mountEl) return;

          ytPlayerRef.current = new YT.Player(mountEl as HTMLElement, {
            width: '100%',
            height: '100%',
            videoId,
            playerVars: {
              autoplay: 1,
              controls: 1,
              enablejsapi: 1,
              origin: window.location.origin,
              playsinline: 1,
              modestbranding: 1,
              rel: 0,
              start: startSec,
            },
            events: {
              onReady: (e) => {
                ytReadyRef.current = true;
                e.target.setVolume(Math.round(effectiveVolume() * 100));
                e.target.playVideo();
                setIsPlaying(true);
              },
              onStateChange: (e) => {
                if (activeEngineRef.current !== 'youtube') return;
                if (e.data === 1) {
                  setIsPlaying(true);
                  const dur = ytPlayerRef.current?.getDuration() ?? 0;
                  if (dur > 0) setDurationMs(Math.round(dur * 1000));
                } else if (e.data === 2) {
                  setIsPlaying(false);
                } else if (e.data === 0) {
                  handleTrackEndedRef.current();
                }
              },
              onError: (e) => {
                if (activeEngineRef.current !== 'youtube') return;
                const code = typeof e?.data === 'number' ? e.data : null;
                ytLastErrorCodeRef.current = code;
                const curVar = activeVariantRef.current;
                const curTrack = activeTrackRef.current;
                if (
                  tryAutoFailover(
                    curTrack,
                    curVar,
                    `受限 (${code ?? '未知'})`,
                  )
                ) {
                  return;
                }
                setIsPlaying(false);
                setNotice(formatYouTubeIFrameError(code), {
                  needsLogin: true,
                  provider: 'ytmusic',
                });
              },
            },
          });
        } catch (err) {
          if (tryAutoFailover(track, variant, '加载失败')) {
            return;
          }
          setIsPlaying(false);
          setNotice(
            err instanceof Error ? err.message : 'YouTube 播放器加载失败',
          );
        }
        return;
      }

      // HTML5 Dual-Deck <audio> + Web Audio Loudness & Crossfade engine
      stopYouTubeEngine();
      stopMusicKitEngine();
      activeEngineRef.current = 'audio';
      const url = resolveAudioUrl(variant);
      const engine = audioEngineRef.current;
      if (!url || !engine) {
        if (tryAutoFailover(track, variant, '无可用音频流')) {
          return;
        }
        setIsPlaying(false);
        setNotice('当前无可用音频流');
        return;
      }

      const resumePos =
        resumeMs > 0 && variant.playbackKind !== 'preview' ? resumeMs : 0;

      try {
        engine.setVolume(effectiveVolume());
        await engine.loadAndPlay(url, {
          resumeMs: resumePos,
          fadeDurationSec: fadeSec,
        });
        setIsPlaying(true);
      } catch (err) {
        // Ignore expected AbortError caused by rapid track switching
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (tryAutoFailover(track, variant, '音频流不可用', { resumeMs: resumePos })) {
          return;
        }
        if (variant.provider === 'ytmusic') {
          setIsPlaying(false);
          void reportYouTubeStreamFailure(variant);
          return;
        }
        setIsPlaying(false);
        setNotice(err instanceof Error ? err.message : '音频流播放失败', {
          needsLogin: variant.provider === 'qqmusic',
          provider: variant.provider,
        });
      }
    },
    [
      effectiveVolume,
      reportYouTubeStreamFailure,
      setNotice,
      stopAudioEngine,
      stopMusicKitEngine,
      stopYouTubeEngine,
      tryAutoFailover,
    ],
  );

  startVariantPlaybackRef.current = startVariantPlayback;

  // Handle HTML5 loadedmetadata (update duration & detect VIP 30s trial clips)
  const handleAudioMetadata = useCallback(
    (durSec: number) => {
      const durMs = Math.round(durSec * 1000);
      durationMsRef.current = durMs;
      setDurationMs(durMs);

      const curTrack = activeTrackRef.current;
      const curVar = activeVariantRef.current;
      if (
        audioSettingsRef.current.autoFailover &&
        isLikelyVipPreviewClip(curVar, curTrack, durSec)
      ) {
        tryAutoFailover(curTrack, curVar, '仅 VIP 试听片段', {
          excludeProvider: curVar?.provider,
          preferFullLengthOnly: true,
        });
      }
    },
    [tryAutoFailover],
  );

  // Handle HTML5 audio stream error -> universal Auto-Failover
  const handleAudioError = useCallback(() => {
    const v = activeVariantRef.current;
    const t = activeTrackRef.current;
    if (
      tryAutoFailover(t, v, '播放受限', {
        resumeMs: currentTimeMsRef.current,
      })
    ) {
      return;
    }

    if (v?.provider === 'ytmusic') {
      setIsPlaying(false);
      void reportYouTubeStreamFailure(v);
      return;
    }

    setIsPlaying(false);
    if (v?.provider === 'qqmusic' && v.streamUrl) {
      void fetch(v.streamUrl, { headers: { Range: 'bytes=0-1' } })
        .then(async (r) => {
          const body = (await r.json().catch(() => null)) as {
            error?: string;
          } | null;
          setNotice(body?.error || 'QQ Music 需要登录或 VIP 会员', {
            needsLogin: r.status === 403,
            provider: 'qqmusic',
          });
        })
        .catch(() => {
          setNotice('QQ Music 音频流加载失败', {
            needsLogin: true,
            provider: 'qqmusic',
          });
        });
      return;
    }

    setNotice('播放失败，请切换其他音源', {
      provider: v?.provider ?? null,
    });
  }, [reportYouTubeStreamFailure, setNotice, tryAutoFailover]);

  const playTrack = useCallback(
    (
      track: CanonicalTrack,
      preferredProvider?: ProviderId,
      newQueue?: CanonicalTrack[],
    ) => {
      let targetQueue = queueRef.current;
      let nextIndex = queueIndexRef.current;

      if (newQueue && newQueue.length > 0) {
        shuffleHistoryRef.current = [];
        targetQueue = newQueue.slice(0, 100);
        nextIndex = targetQueue.findIndex(
          (t) => t.canonicalId === track.canonicalId,
        );
        if (nextIndex === -1) {
          targetQueue = [track, ...targetQueue].slice(0, 100);
          nextIndex = 0;
        }
        queueRef.current = targetQueue;
        queueIndexRef.current = nextIndex;
        setQueue(targetQueue);
        setQueueIndex(nextIndex);
      } else {
        const existingIdx = targetQueue.findIndex(
          (t) => t.canonicalId === track.canonicalId,
        );
        if (existingIdx >= 0) {
          queueIndexRef.current = existingIdx;
          setQueueIndex(existingIdx);
        } else {
          const updated = [...targetQueue, track].slice(-100);
          const idx = updated.length - 1;
          queueRef.current = updated;
          queueIndexRef.current = idx;
          setQueue(updated);
          setQueueIndex(idx);
        }
      }

      const variant = pickBestPlayableVariant(track, preferredProvider);
      if (!variant) {
        setNotice('当前无可用音源');
        return;
      }
      void startVariantPlayback(track, variant, {
        resumeMs: 0,
        recordHist: true,
        resetFailover: true,
      });
    },
    [setNotice, startVariantPlayback],
  );

  const switchSource = useCallback(
    (provider: ProviderId) => {
      const track = activeTrackRef.current;
      if (!track) return;
      const target = track.sources.find((s) => s.provider === provider);
      if (!target) return;
      const keepProgress =
        target.playbackKind !== 'preview' &&
        activeVariantRef.current?.playbackKind !== 'preview'
          ? currentTimeMsRef.current
          : 0;
      void startVariantPlayback(track, target, {
        resumeMs: keepProgress,
        recordHist: false,
        resetFailover: true,
        fadeDurationSec: 0.25,
      });
    },
    [startVariantPlayback],
  );

  const togglePlay = useCallback(() => {
    const track = activeTrackRef.current;
    const variant = activeVariantRef.current;
    if (!variant || !track) return;

    if (activeEngineRef.current === 'none') {
      void startVariantPlayback(track, variant, {
        resumeMs: currentTimeMsRef.current,
        recordHist: false,
        resetFailover: true,
        fadeDurationSec: 0,
      });
      return;
    }

    if (activeEngineRef.current === 'musickit' && mkInstanceRef.current) {
      if (isPlayingRef.current) {
        mkInstanceRef.current.pause();
        setIsPlaying(false);
      } else {
        void mkInstanceRef.current.play().then(() => setIsPlaying(true));
      }
      return;
    }

    if (activeEngineRef.current === 'youtube' && ytPlayerRef.current) {
      if (isPlayingRef.current) {
        ytPlayerRef.current.pauseVideo();
        setIsPlaying(false);
      } else {
        ytPlayerRef.current.playVideo();
        setIsPlaying(true);
      }
      return;
    }

    const engine = audioEngineRef.current;
    if (activeEngineRef.current === 'audio' && engine && engine.hasActiveSrc) {
      if (engine.isPaused) {
        void engine.resume().then(() => setIsPlaying(true));
      } else {
        engine.pause();
        setIsPlaying(false);
      }
    }
  }, [startVariantPlayback]);

  const stopPlayback = useCallback(() => {
    stopAudioEngine(0.12);
    stopYouTubeEngine();
    stopMusicKitEngine();
    activeEngineRef.current = 'none';
    setIsPlaying(false);
    currentTimeMsRef.current = 0;
    setCurrentTimeMs(0);
  }, [stopAudioEngine, stopMusicKitEngine, stopYouTubeEngine]);

  const seekTo = useCallback((ms: number) => {
    const maxMs = durationMsRef.current > 0 ? durationMsRef.current : Infinity;
    const clamped = Math.min(maxMs, Math.max(0, ms));
    currentTimeMsRef.current = clamped;
    setCurrentTimeMs(clamped);
    if (activeEngineRef.current === 'musickit' && mkInstanceRef.current) {
      void mkInstanceRef.current.seekToTime(clamped / 1000);
    } else if (activeEngineRef.current === 'youtube' && ytPlayerRef.current) {
      ytPlayerRef.current.seekTo(clamped / 1000, true);
    } else if (activeEngineRef.current === 'audio' && audioEngineRef.current) {
      audioEngineRef.current.seek(clamped / 1000);
    }
  }, []);

  const setVolume = useCallback(
    (vol: number) => {
      const clamped = Math.min(1, Math.max(0, vol));
      volumeRef.current = clamped;
      setVolumeState(clamped);
      const nextMuted = clamped > 0 ? false : mutedRef.current;
      if (nextMuted !== mutedRef.current) {
        mutedRef.current = nextMuted;
        setMuted(nextMuted);
      }
      applyEngineVolume(clamped, nextMuted);
    },
    [applyEngineVolume],
  );

  const toggleMute = useCallback(() => {
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMuted(nextMuted);
    applyEngineVolume(volumeRef.current, nextMuted);
  }, [applyEngineVolume]);

  const setPlayMode = useCallback((mode: PlayMode) => {
    if (mode !== 'shuffle') {
      shuffleHistoryRef.current = [];
    }
    playModeRef.current = mode;
    setPlayModeState(mode);
  }, []);

  const cyclePlayMode = useCallback(() => {
    setPlayMode(cyclePlayModeValue(playModeRef.current));
  }, [setPlayMode]);

  const advanceToQueueIndex = useCallback(
    (
      nextIdx: number,
      recordShufflePrev: boolean,
      fadeDurationSec?: number,
    ) => {
      const q = queueRef.current;
      const curIdx = queueIndexRef.current;
      const track = q[nextIdx];
      if (!track) return;
      const variant = pickBestPlayableVariant(track);
      if (!variant) return;
      if (
        recordShufflePrev &&
        curIdx >= 0 &&
        curIdx < q.length &&
        curIdx !== nextIdx
      ) {
        shuffleHistoryRef.current = [
          ...shuffleHistoryRef.current.slice(-49),
          curIdx,
        ];
      }
      queueIndexRef.current = nextIdx;
      setQueueIndex(nextIdx);
      void startVariantPlayback(track, variant, {
        resumeMs: 0,
        recordHist: true,
        resetFailover: true,
        fadeDurationSec,
      });
    },
    [startVariantPlayback],
  );

  // Overlapping Crossfade triggered near end of current HTML5 audio track
  const handleCrossfadeTrigger = useCallback(() => {
    const cfSec = audioSettingsRef.current.crossfadeSec;
    if (cfSec <= 0) return;
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    const mode = playModeRef.current;
    if (mode === 'repeat-one') return;

    const nextIdx = pickNextQueueIndex(q.length, idx, mode, {
      isAutoAdvance: true,
    });
    if (nextIdx === null || nextIdx === idx) return;

    const nextTrackItem = q[nextIdx];
    const nextVariant = nextTrackItem
      ? pickBestPlayableVariant(nextTrackItem)
      : undefined;
    // Only overlap-crossfade when the incoming track is also an HTML5 audio stream
    if (!nextVariant || !isHtmlAudioKind(nextVariant.playbackKind)) {
      return;
    }
    advanceToQueueIndex(nextIdx, mode === 'shuffle', cfSec);
  }, [advanceToQueueIndex]);

  const handleTrackEnded = useCallback(() => {
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    const mode = playModeRef.current;
    const nextIdx = pickNextQueueIndex(q.length, idx, mode, {
      isAutoAdvance: true,
    });

    if (nextIdx === null) {
      setIsPlaying(false);
      return;
    }

    if (nextIdx === idx && idx >= 0) {
      currentTimeMsRef.current = 0;
      setCurrentTimeMs(0);
      if (
        activeEngineRef.current === 'audio' &&
        audioEngineRef.current &&
        audioEngineRef.current.hasActiveSrc
      ) {
        audioEngineRef.current.seek(0);
        void audioEngineRef.current.resume().then(() => setIsPlaying(true));
        return;
      }
      if (
        activeEngineRef.current === 'youtube' &&
        ytPlayerRef.current &&
        ytReadyRef.current
      ) {
        ytPlayerRef.current.seekTo(0, true);
        ytPlayerRef.current.playVideo();
        setIsPlaying(true);
        return;
      }
      const curTrack = activeTrackRef.current;
      const curVar = activeVariantRef.current;
      if (curTrack && curVar) {
        void startVariantPlayback(curTrack, curVar, {
          resumeMs: 0,
          recordHist: false,
          resetFailover: true,
          fadeDurationSec: 0,
        });
      } else {
        setIsPlaying(false);
      }
      return;
    }

    advanceToQueueIndex(nextIdx, mode === 'shuffle', 0);
  }, [advanceToQueueIndex, startVariantPlayback]);

  const nextTrack = useCallback(() => {
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    const mode = playModeRef.current;
    const nextIdx = pickNextQueueIndex(q.length, idx, mode, {
      isAutoAdvance: false,
    });
    if (nextIdx === null) return;
    advanceToQueueIndex(nextIdx, mode === 'shuffle');
  }, [advanceToQueueIndex]);

  const prevTrack = useCallback(() => {
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    const mode = playModeRef.current;
    if (q.length === 0) return;

    let prevIdx: number | null = null;
    if (mode === 'shuffle') {
      while (shuffleHistoryRef.current.length > 0) {
        const candidate = shuffleHistoryRef.current.pop()!;
        if (candidate >= 0 && candidate < q.length && candidate !== idx) {
          prevIdx = candidate;
          break;
        }
      }
    }
    if (prevIdx === null) {
      prevIdx = pickPrevQueueIndex(q.length, idx, mode);
    }
    if (prevIdx === null) return;
    advanceToQueueIndex(prevIdx, false);
  }, [advanceToQueueIndex]);

  const enqueueTrack = useCallback((track: CanonicalTrack) => {
    setQueue((prev) => {
      if (prev.some((t) => t.canonicalId === track.canonicalId)) return prev;
      const next = [...prev, track].slice(-100);
      queueRef.current = next;
      return next;
    });
  }, []);

  const playNextTrack = useCallback((track: CanonicalTrack) => {
    const res = insertPlayNext(queueRef.current, queueIndexRef.current, track);
    const trimmed = res.queue.slice(0, 100);
    queueRef.current = trimmed;
    queueIndexRef.current = res.nextIndex;
    setQueue(trimmed);
    setQueueIndex(res.nextIndex);
  }, []);

  const clearQueue = useCallback(() => {
    stopAudioEngine(0);
    stopYouTubeEngine();
    stopMusicKitEngine();
    activeEngineRef.current = 'none';
    failedAttemptsRef.current.clear();
    shuffleHistoryRef.current = [];
    queueRef.current = [];
    queueIndexRef.current = -1;
    activeTrackRef.current = null;
    activeVariantRef.current = null;
    currentTimeMsRef.current = 0;
    durationMsRef.current = 0;
    setQueue([]);
    setQueueIndex(-1);
    setActiveTrack(null);
    setActiveVariant(null);
    setIsPlaying(false);
    setCurrentTimeMs(0);
    setDurationMs(0);
    setNotice(null);
  }, [setNotice, stopAudioEngine, stopMusicKitEngine, stopYouTubeEngine]);

  const removeQueueItem = useCallback(
    (index: number) => {
      const { queue: nextQ, nextIndex, removedActive } = removeFromQueue(
        queueRef.current,
        queueIndexRef.current,
        index,
      );
      shuffleHistoryRef.current = shuffleHistoryRef.current.filter(
        (i) => i >= 0 && i < nextQ.length,
      );

      if (removedActive) {
        if (nextIndex === -1) {
          clearQueue();
          return;
        }
        queueRef.current = nextQ;
        queueIndexRef.current = nextIndex;
        setQueue(nextQ);
        setQueueIndex(nextIndex);
        const nextItem = nextQ[nextIndex];
        const variant = pickBestPlayableVariant(nextItem);
        if (isPlayingRef.current && variant) {
          void startVariantPlayback(nextItem, variant, {
            resumeMs: 0,
            recordHist: true,
            resetFailover: true,
          });
        } else {
          stopAudioEngine(0);
          stopYouTubeEngine();
          stopMusicKitEngine();
          activeEngineRef.current = 'none';
          activeTrackRef.current = nextItem;
          activeVariantRef.current = variant ?? null;
          currentTimeMsRef.current = 0;
          const nextDur = variant?.durationMs ?? nextItem.durationMs ?? 0;
          durationMsRef.current = nextDur;
          setIsPlaying(false);
          setActiveTrack(nextItem);
          setActiveVariant(variant ?? null);
          setCurrentTimeMs(0);
          setDurationMs(nextDur);
        }
        return;
      }

      queueRef.current = nextQ;
      queueIndexRef.current = nextIndex;
      setQueue(nextQ);
      setQueueIndex(nextIndex);
    },
    [
      clearQueue,
      startVariantPlayback,
      stopAudioEngine,
      stopMusicKitEngine,
      stopYouTubeEngine,
    ],
  );

  const moveQueueItem = useCallback((fromIndex: number, toIndex: number) => {
    const { queue: nextQ, nextIndex } = moveInQueue(
      queueRef.current,
      queueIndexRef.current,
      fromIndex,
      toIndex,
    );
    shuffleHistoryRef.current = [];
    queueRef.current = nextQ;
    queueIndexRef.current = nextIndex;
    setQueue(nextQ);
    setQueueIndex(nextIndex);
  }, []);

  const updateActiveTrack = useCallback((track: CanonicalTrack) => {
    setActiveTrack((prev) => {
      if (!prev || prev.canonicalId !== track.canonicalId) return prev;
      return track;
    });
  }, []);

  handleTrackEndedRef.current = handleTrackEnded;
  handleCrossfadeTriggerRef.current = handleCrossfadeTrigger;
  handleAudioErrorRef.current = handleAudioError;
  handleAudioMetadataRef.current = handleAudioMetadata;
  togglePlayRef.current = togglePlay;
  nextTrackRef.current = nextTrack;
  prevTrackRef.current = prevTrack;
  seekToRef.current = seekTo;
  setVolumeRef.current = setVolume;
  setPlayModeRef.current = setPlayMode;
  toggleMuteRef.current = toggleMute;
  stopPlaybackRef.current = stopPlayback;

  const persistPlayerSnapshot = useCallback(() => {
    try {
      const payload: PersistedPlayerState = {
        volume: volumeRef.current,
        muted: mutedRef.current,
        playMode: playModeRef.current,
        queue: queueRef.current.slice(0, 100),
        queueIndex: queueIndexRef.current,
        activeTrack: activeTrackRef.current,
        activeVariantProvider: activeVariantRef.current?.provider,
        currentTimeMs: currentTimeMsRef.current,
        durationMs: durationMsRef.current,
      };
      localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(payload));
      lastSavedProgressAtRef.current = Date.now();
    } catch {
      // ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    persistPlayerSnapshot();
  }, [
    volume,
    muted,
    playMode,
    queue,
    queueIndex,
    activeTrack,
    activeVariant,
    durationMs,
    persistPlayerSnapshot,
  ]);

  useEffect(() => {
    const now = Date.now();
    if (!isPlaying || now - lastSavedProgressAtRef.current >= 2500) {
      persistPlayerSnapshot();
    }
  }, [currentTimeMs, isPlaying, persistPlayerSnapshot]);

  useEffect(() => {
    const flush = () => persistPlayerSnapshot();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [persistPlayerSnapshot]);

  // System Media Integration (navigator.mediaSession fallback for browsers / macOS / Windows)
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || typeof MediaMetadata === 'undefined') return;
    if (!activeTrack) {
      ms.metadata = null;
      return;
    }
    const proxiedCover = proxyImageUrl(activeTrack.coverUrl);
    let absCover: string | undefined;
    if (proxiedCover) {
      try {
        absCover = new URL(proxiedCover, window.location.origin).toString();
      } catch {
        absCover = undefined;
      }
    }
    ms.metadata = new MediaMetadata({
      title: activeTrack.title,
      artist: activeTrack.artists.join(' / '),
      album: activeTrack.album ?? '',
      ...(absCover ? { artwork: [{ src: absCover }] } : {}),
    });
  }, [activeTrack]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    ms.playbackState = !activeTrack
      ? 'none'
      : isPlaying
        ? 'playing'
        : 'paused';
  }, [activeTrack, isPlaying]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || typeof ms.setPositionState !== 'function') return;
    const now = Date.now();
    if (isPlaying && now - lastMediaPosSyncAtRef.current < 1000) return;
    if (durationMs > 0 && currentTimeMs >= 0 && currentTimeMs <= durationMs) {
      try {
        ms.setPositionState({
          duration: durationMs / 1000,
          playbackRate: 1,
          position: currentTimeMs / 1000,
        });
        lastMediaPosSyncAtRef.current = now;
      } catch {
        // ignore transient position mismatch
      }
    }
  }, [activeTrack, isPlaying, currentTimeMs, durationMs]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const safeBind = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action in host environment
      }
    };

    safeBind('play', () => {
      if (!isPlayingRef.current) togglePlayRef.current();
    });
    safeBind('pause', () => {
      if (isPlayingRef.current) togglePlayRef.current();
    });
    safeBind('previoustrack', () => prevTrackRef.current());
    safeBind('nexttrack', () => nextTrackRef.current());
    safeBind('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        seekToRef.current(details.seekTime * 1000);
      }
    });
    safeBind('seekbackward', (details) => {
      const offsetMs = (details.seekOffset ?? 10) * 1000;
      seekToRef.current(Math.max(0, currentTimeMsRef.current - offsetMs));
    });
    safeBind('seekforward', (details) => {
      const offsetMs = (details.seekOffset ?? 10) * 1000;
      seekToRef.current(currentTimeMsRef.current + offsetMs);
    });
    safeBind('stop', () => {
      stopPlaybackRef.current();
    });

    return () => {
      for (const act of [
        'play',
        'pause',
        'previoustrack',
        'nexttrack',
        'seekto',
        'seekbackward',
        'seekforward',
        'stop',
      ] as MediaSessionAction[]) {
        safeBind(act, null);
      }
    };
  }, []);

  // Desktop Tray + Linux D-Bus MPRIS full playback metadata & live position sync
  const reportToDesktop = useCallback(() => {
    const track = activeTrackRef.current;
    const variant = activeVariantRef.current;
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    const mode = playModeRef.current;

    const proxiedCover = track ? proxyImageUrl(track.coverUrl) : undefined;
    let absCover = '';
    if (proxiedCover) {
      try {
        absCover = new URL(proxiedCover, window.location.origin).toString();
      } catch {
        absCover = '';
      }
    }

    const canGoNext =
      pickNextQueueIndex(q.length, idx, mode, { isAutoAdvance: false }) !==
      null;
    const canGoPrevious =
      q.length > 0 &&
      (mode === 'shuffle' || pickPrevQueueIndex(q.length, idx, mode) !== null);

    window.m3Desktop?.reportPlaybackState?.({
      trackId: track?.canonicalId ?? '',
      title: track?.title ?? '',
      artist: track?.artists.join(' / ') ?? '',
      album: track?.album ?? '',
      artUrl: absCover,
      provider: variant?.provider ?? '',
      isPlaying: isPlayingRef.current,
      positionMs: currentTimeMsRef.current,
      durationMs: durationMsRef.current,
      playMode: mode,
      volume: effectiveVolume(),
      canGoNext,
      canGoPrevious,
    });
    lastDesktopPosSyncAtRef.current = Date.now();
  }, [effectiveVolume]);

  useEffect(() => {
    document.title = activeTrack ? `${activeTrack.title} — M3` : 'M3';
    reportToDesktop();
  }, [
    activeTrack,
    activeVariant,
    isPlaying,
    durationMs,
    playMode,
    volume,
    muted,
    queue.length,
    queueIndex,
    reportToDesktop,
  ]);

  useEffect(() => {
    const now = Date.now();
    if (!isPlaying || now - lastDesktopPosSyncAtRef.current >= 1500) {
      reportToDesktop();
    }
  }, [currentTimeMs, isPlaying, reportToDesktop]);

  // Listen to commands dispatched from Electron tray menu & Linux D-Bus MPRIS
  useEffect(() => {
    const unsub = window.m3Desktop?.onPlayerCommand?.((cmd) => {
      if (typeof cmd === 'string') {
        if (cmd === 'play') {
          if (!isPlayingRef.current) togglePlayRef.current();
        } else if (cmd === 'pause') {
          if (isPlayingRef.current) togglePlayRef.current();
        } else if (cmd === 'toggle-play') {
          togglePlayRef.current();
        } else if (cmd === 'stop') {
          stopPlaybackRef.current();
        } else if (cmd === 'next') {
          nextTrackRef.current();
        } else if (cmd === 'prev') {
          prevTrackRef.current();
        } else if (cmd === 'toggle-mute') {
          toggleMuteRef.current();
        }
        return;
      }
      if (cmd && typeof cmd === 'object') {
        if (cmd.type === 'seek-to') {
          seekToRef.current(cmd.positionMs);
        } else if (cmd.type === 'seek-by') {
          seekToRef.current(
            Math.max(0, currentTimeMsRef.current + cmd.offsetMs),
          );
        } else if (cmd.type === 'set-volume') {
          setVolumeRef.current(cmd.volume);
        } else if (cmd.type === 'set-play-mode') {
          setPlayModeRef.current(cmd.mode);
        }
      }
    });
    return () => unsub?.();
  }, []);

  // Poll YouTube & MusicKit progress smoothly for lyric synchronization
  useEffect(() => {
    if (
      !isPlaying ||
      (activeVariant?.playbackKind !== 'youtube' &&
        activeVariant?.playbackKind !== 'musickit')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (activeEngineRef.current === 'youtube') {
        if (!ytPlayerRef.current || !ytReadyRef.current) return;
        try {
          const cur = ytPlayerRef.current.getCurrentTime();
          const dur = ytPlayerRef.current.getDuration();
          if (Number.isFinite(cur)) {
            const ms = Math.round(cur * 1000);
            currentTimeMsRef.current = ms;
            setCurrentTimeMs(ms);
          }
          if (Number.isFinite(dur) && dur > 0) {
            const durMs = Math.round(dur * 1000);
            durationMsRef.current = durMs;
            setDurationMs(durMs);
          }
        } catch {
          // ignore transient iframe error
        }
      } else if (
        activeEngineRef.current === 'musickit' &&
        mkInstanceRef.current
      ) {
        const cur = mkInstanceRef.current.currentPlaybackTime ?? 0;
        const dur = mkInstanceRef.current.currentPlaybackDuration ?? 0;
        if (Number.isFinite(cur)) {
          const ms = Math.round(cur * 1000);
          currentTimeMsRef.current = ms;
          setCurrentTimeMs(ms);
        }
        if (Number.isFinite(dur) && dur > 0) {
          const durMs = Math.round(dur * 1000);
          durationMsRef.current = durMs;
          setDurationMs(durMs);
        }
        if (
          dur > 0 &&
          cur >= dur - 0.35 &&
          mkInstanceRef.current.isPlaying === false
        ) {
          handleTrackEndedRef.current();
        }
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [isPlaying, activeVariant]);

  return (
    <PlayerContext.Provider
      value={{
        activeTrack,
        activeVariant,
        isPlaying,
        currentTimeMs,
        durationMs,
        volume,
        muted,
        playMode,
        queue,
        queueIndex,
        showVideoDrawer,
        playbackNotice,
        playbackNoticeNeedsLogin,
        noticeProvider,
        audioSettings,
        updateAudioSettings,
        setShowVideoDrawer,
        clearNotice: () => setNotice(null),
        playTrack,
        switchSource,
        togglePlay,
        seekTo,
        setVolume,
        toggleMute,
        setPlayMode,
        cyclePlayMode,
        nextTrack,
        prevTrack,
        enqueueTrack,
        playNextTrack,
        removeQueueItem,
        moveQueueItem,
        clearQueue,
        updateActiveTrack,
      }}
    >
      {children}

      {/* Persistent YouTube IFrame container (offscreen real dimensions + floating mini-player) */}
      <div
        className={
          showVideoDrawer && activeVariant?.provider === 'ytmusic'
            ? 'fixed bottom-16 right-4 z-40 w-80 aspect-video rounded-lg overflow-hidden border border-[var(--border)] bg-black shadow-2xl'
            : 'fixed -left-[9999px] bottom-0 w-[240px] h-[135px] overflow-hidden pointer-events-none'
        }
      >
        <div ref={ytContainerRef} className="w-full h-full" />
      </div>
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}
