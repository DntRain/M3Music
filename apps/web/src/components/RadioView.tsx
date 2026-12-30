import { tr, trackCount } from '../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Disc3,
  FileText,
  Heart,
  ListPlus,
  Loader2,
  PanelLeft,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  X,
} from 'lucide-react';
import type {
  CanonicalTrack,
  Playlist,
  ProviderId,
  RadioFeedTrack,
  RadioMode,
  RadioSeed,
} from '@m3/shared';
import { usePlayer, usePlayerTime } from '../contexts/PlayerContext';
import {
  PROVIDER_UI_META,
  api,
  formatDuration,
  playbackBadgeLabel,
} from '../lib/api';
import { ExpandableTrackRow } from './ExpandableTrackRow';
import { CoverArt } from './CoverArt';
import { ProviderIcon } from './ProviderIcon';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';

interface PersistedRadioSession {
  owner: symbol;
  source: ProviderId;
  mode: RadioMode;
  style: string;
  seed: RadioSeed | null;
  seedLabel?: string;
  items: RadioFeedTrack[];
  activeIndex: number;
  cursors: Record<string, string>;
  seenIds: string[];
}

let cachedRadioSession: PersistedRadioSession | null = null;

const PRESET_STYLES = [
  '华语流行',
  'R&B',
  'City Pop',
  '独立摇滚',
  '民谣',
  '爵士',
  '电子',
  '说唱',
  '复古港乐',
  '日系摇滚',
  '轻音乐',
  '欧美流行',
];

function toRadioSeed(track: CanonicalTrack): RadioSeed {
  const primary =
    track.sources.find((s) => s.provider === track.primarySource) ??
    track.sources[0];
  return {
    title: track.title,
    artists: track.artists,
    canonicalId: track.canonicalId,
    provider: primary?.provider ?? track.primarySource,
    providerTrackId: primary?.providerTrackId,
  };
}

function RadioProgressBar({
  isCurrentPlayingInPlayer,
  fallbackDurationMs,
  onSeekTo,
}: {
  isCurrentPlayingInPlayer: boolean;
  fallbackDurationMs: number;
  onSeekTo: (ms: number) => void;
}) {
  const { currentTimeMs, durationMs } = usePlayerTime();
  const effectiveDurMs =
    isCurrentPlayingInPlayer && durationMs > 0
      ? durationMs
      : fallbackDurationMs;
  const progressRatio =
    isCurrentPlayingInPlayer && effectiveDurMs > 0
      ? Math.min(1, Math.max(0, currentTimeMs / effectiveDurMs))
      : 0;

  return (
    <div className="pt-2 space-y-1.5 max-w-[380px] mx-auto">
      <div
        role="slider"
        tabIndex={0}
        aria-label={tr('播放进度')}
        aria-valuemin={0}
        aria-valuemax={effectiveDurMs}
        aria-valuenow={isCurrentPlayingInPlayer ? currentTimeMs : 0}
        onClick={(e) => {
          if (!isCurrentPlayingInPlayer || effectiveDurMs <= 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(
            1,
            Math.max(0, (e.clientX - rect.left) / rect.width),
          );
          onSeekTo(Math.round(ratio * effectiveDurMs));
        }}
        className={`h-1.5 w-full rounded-full bg-[var(--foreground)]/14 overflow-hidden ${
          isCurrentPlayingInPlayer && effectiveDurMs > 0
            ? 'cursor-pointer'
            : 'cursor-default'
        }`}
      >
        <div
          className="h-full w-full rounded-full bg-[var(--foreground)] origin-left transition-transform duration-150 ease-out"
          style={{ transform: `scaleX(${progressRatio})` }}
        />
      </div>
      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--muted-foreground)]">
        <span>
          {isCurrentPlayingInPlayer ? formatDuration(currentTimeMs) : '0:00'}
        </span>
        <span>{formatDuration(effectiveDurMs)}</span>
      </div>
    </div>
  );
}

export function RadioView({
  shortcutsEnabled,
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  radioSource,
  onOpenRadioSettings,
  savedIds,
  playlists,
  onToggleSave,
  onAddToPlaylist,
  onInspectTrack,
  incomingSeed,
  onConsumeIncomingSeed,
}: {
  shortcutsEnabled: boolean;
  compactMode?: boolean;
  onSelectTopMode?: (mode: TopCapsuleMode) => void;
  onOpenPalette?: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  radioSource: ProviderId;
  onOpenRadioSettings: () => void;
  savedIds: Set<string>;
  playlists: Playlist[];
  onToggleSave: (track: CanonicalTrack) => void;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
  incomingSeed?: RadioSeed | null;
  onConsumeIncomingSeed?: () => void;
}) {
  const {
    activeTrack,
    activeVariant,
    isPlaying,
    playTrack,
    enqueueTrack,
    queue,
    queueOwner,
    removeQueueItem,
    switchSource,
    togglePlay,
    seekTo,
  } = usePlayer();

  const [mode, setMode] = useState<RadioMode>(
    () => cachedRadioSession?.source === radioSource
      ? cachedRadioSession.mode
      : radioSource !== 'qqmusic' && activeTrack ? 'seed' : 'taste',
  );
  const [style, setStyle] = useState<string>(
    () => cachedRadioSession?.style ?? 'City Pop',
  );
  const [customStyleInput, setCustomStyleInput] = useState('');
  const [seed, setSeed] = useState<RadioSeed | null>(
    () =>
      cachedRadioSession?.seed ??
      (activeTrack ? toRadioSeed(activeTrack) : null),
  );
  const [seedLabel, setSeedLabel] = useState<string | undefined>(
    () => cachedRadioSession?.seedLabel,
  );
  const [items, setItems] = useState<RadioFeedTrack[]>(
    () =>
      cachedRadioSession?.source === radioSource
        ? cachedRadioSession.items
        : [],
  );
  const [activeIndex, setActiveIndex] = useState<number>(
    () =>
      cachedRadioSession?.source === radioSource
        ? cachedRadioSession.activeIndex
        : 0,
  );

  const [loading, setLoading] = useState(false);
  const [prefetching, setPrefetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [playlistMenuOpen, setPlaylistMenuOpen] = useState(false);
  const [justAddedPlaylistId, setJustAddedPlaylistId] = useState<string | null>(
    null,
  );

  const cursorsRef = useRef<Record<string, string>>(
    cachedRadioSession?.source === radioSource
      ? cachedRadioSession.cursors
      : {},
  );
  const seenIdsRef = useRef<Set<string>>(
    new Set(
      cachedRadioSession?.source === radioSource
        ? cachedRadioSession.seenIds
        : [],
    ),
  );
  const itemsRef = useRef<RadioFeedTrack[]>(items);
  itemsRef.current = items;
  const activeIndexRef = useRef<number>(activeIndex);
  activeIndexRef.current = activeIndex;
  // A song may also occur in a manually created queue. Only modify this radio session's queue.
  const ownerRef = useRef(cachedRadioSession?.owner ?? Symbol('radio'));
  const ownsQueue = queueOwner === ownerRef.current;
  const playingIdRef = useRef<string | undefined>(undefined);
  playingIdRef.current = ownsQueue ? activeTrack?.canonicalId : undefined;
  const sourceRef = useRef<ProviderId>(radioSource);
  sourceRef.current = radioSource;
  const modeRef = useRef<RadioMode>(mode);
  modeRef.current = mode;
  const styleRef = useRef<string>(style);
  styleRef.current = style;
  const seedRef = useRef<RadioSeed | null>(seed);
  seedRef.current = seed;
  const loadedSourceRef = useRef<ProviderId | null>(
    cachedRadioSession?.source === radioSource &&
      cachedRadioSession.items.length > 0
      ? radioSource
      : null,
  );
  const fetchGenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const prefetchRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const settlePlayTimerRef = useRef<number | null>(null);
  const lastSyncedTrackIdRef = useRef<string | null>(
    activeTrack?.canonicalId ?? null,
  );

  const clearSettlePlayTimer = useCallback(() => {
    if (settlePlayTimerRef.current !== null) {
      window.clearTimeout(settlePlayTimerRef.current);
      settlePlayTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    cachedRadioSession = {
      owner: ownerRef.current,
      source: radioSource,
      mode,
      style,
      seed,
      seedLabel,
      items,
      activeIndex,
      cursors: cursorsRef.current,
      seenIds: Array.from(seenIdsRef.current).slice(-240),
    };
  }, [radioSource, mode, style, seed, seedLabel, items, activeIndex]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      prefetchRef.current?.abort();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (settlePlayTimerRef.current !== null) {
        window.clearTimeout(settlePlayTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!playlistMenuOpen) return;
    const onDown = () => setPlaylistMenuOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [playlistMenuOpen]);

  const playDeckAt = useCallback(
    (deck: RadioFeedTrack[], index: number) => {
      clearSettlePlayTimer();
      const target = deck[index];
      if (!target) return;
      setActiveIndex(index);
      const upcomingTracks = deck.map((d) => d.track);
      const preferred =
        target.track.sources.find((s) => s.playbackKind !== 'external')
          ?.provider ?? target.track.primarySource;
      playTrack(target.track, preferred, upcomingTracks, ownerRef.current);
    },
    [clearSettlePlayTimer, playTrack],
  );

  const scheduleSettlePlay = useCallback(
    (index: number, delayMs = 700) => {
      clearSettlePlayTimer();
      settlePlayTimerRef.current = window.setTimeout(() => {
        settlePlayTimerRef.current = null;
        const deck = itemsRef.current;
        if (index >= 0 && index < deck.length && activeIndexRef.current === index) {
          playDeckAt(deck, index);
        }
      }, delayMs);
    },
    [clearSettlePlayTimer, playDeckAt],
  );

  const loadFreshFeed = useCallback(
    async (opts: {
      nextSource: ProviderId;
      nextMode: RadioMode;
      nextStyle?: string;
      nextSeed?: RadioSeed | null;
      resetSeen?: boolean;
    }) => {
      abortRef.current?.abort();
      prefetchRef.current?.abort();
      prefetchRef.current = null;
      setPrefetching(false);
      clearSettlePlayTimer();
      const controller = new AbortController();
      abortRef.current = controller;
      const gen = ++fetchGenRef.current;

      const resolvedStyle = (opts.nextStyle ?? styleRef.current).trim();
      const resolvedSeed =
        opts.nextSeed !== undefined ? opts.nextSeed : seedRef.current;

      setLoading(true);
      setError(null);
      setMode(opts.nextMode);
      if (opts.nextStyle !== undefined) setStyle(resolvedStyle);
      if (opts.nextSeed !== undefined) setSeed(resolvedSeed);
      // "New picks" for a QQ search must advance past the already seen page.
      const continueSearch = opts.nextSource === 'qqmusic' && !opts.resetSeen &&
        loadedSourceRef.current === opts.nextSource && modeRef.current === opts.nextMode &&
        ((opts.nextMode === 'style' && resolvedStyle === styleRef.current) ||
         (opts.nextMode === 'seed' && resolvedSeed === seedRef.current));
      if (!continueSearch) cursorsRef.current = {};
      if (opts.resetSeen || (loadedSourceRef.current && loadedSourceRef.current !== opts.nextSource)) {
        seenIdsRef.current.clear();
      }
      loadedSourceRef.current = opts.nextSource;
      ownerRef.current = Symbol('radio');
      itemsRef.current = [];
      setItems([]);
      setActiveIndex(0);

      try {
        const res = await api.getRadioFeed(
          {
            source: opts.nextSource,
            cursors: continueSearch ? cursorsRef.current : undefined,
            mode: opts.nextMode,
            style: opts.nextMode === 'style' ? resolvedStyle : undefined,
            seedTrack:
              opts.nextMode === 'seed' && resolvedSeed
                ? resolvedSeed
                : undefined,
            excludeIds: Array.from(seenIdsRef.current).slice(-180),
            limit: 12,
          },
          controller.signal,
        );
        if (controller.signal.aborted || gen !== fetchGenRef.current) return;

        setSeedLabel(res.seedLabel);
        cursorsRef.current = res.cursors ?? {};
        for (const ft of res.tracks) {
          seenIdsRef.current.add(ft.track.canonicalId);
        }

        if (res.tracks.length === 0) {
          setItems([]);
          setActiveIndex(0);
          const failedEntry = Object.values(res.providerStatus).find(
            (s) => !s.ok && s.error,
          );
          setError(
            failedEntry?.error
              ? tr('未能获取漫游曲目：{0}', tr(failedEntry.error))
              : opts.nextSource === 'local'
                ? tr('暂无可推荐的本地曲目。可以重新加载，或在设置里添加音乐文件夹。')
                : tr('暂无更多曲目。可以重新加载，或换个音源试试。'),
          );
          return;
        }

        setItems(res.tracks);
        setActiveIndex(0);
      } catch (err) {
        if (controller.signal.aborted || gen !== fetchGenRef.current) return;
        setError(err instanceof Error ? err.message : tr('加载漫游失败'));
      } finally {
        if (!controller.signal.aborted && gen === fetchGenRef.current) {
          setLoading(false);
        }
      }
    },
    [clearSettlePlayTimer],
  );

  const appendMoreFeed = useCallback(async () => {
    if (prefetchRef.current || loading || itemsRef.current.length === 0) return;
    const controller = new AbortController();
    prefetchRef.current = controller;
    setPrefetching(true);
    const gen = fetchGenRef.current;

    try {
      const res = await api.getRadioFeed({
        source: sourceRef.current,
        mode: modeRef.current,
        style: modeRef.current === 'style' ? styleRef.current : undefined,
        seedTrack:
          modeRef.current === 'seed' && seedRef.current
            ? seedRef.current
            : undefined,
        excludeIds: Array.from(seenIdsRef.current).slice(-220),
        cursors: cursorsRef.current,
        limit: 10,
      }, controller.signal);
      if (controller.signal.aborted || gen !== fetchGenRef.current) return;

      cursorsRef.current = res.cursors ?? {};
      const existingIds = new Set(
        itemsRef.current.map((x) => x.track.canonicalId),
      );
      const fresh = res.tracks.filter(
        (ft) => !existingIds.has(ft.track.canonicalId),
      );
      for (const ft of fresh) {
        seenIdsRef.current.add(ft.track.canonicalId);
      }
      if (fresh.length > 0) {
        setItems((prev) => [...prev, ...fresh]);
        const isRadioActiveInPlayer = itemsRef.current.some(
          (x) => x.track.canonicalId === playingIdRef.current,
        );
        if (isRadioActiveInPlayer) {
          for (const ft of fresh) {
            enqueueTrack(ft.track);
          }
        }
      }
    } catch {
      // silent background prefetch failure
    } finally {
      if (prefetchRef.current === controller) {
        prefetchRef.current = null;
        setPrefetching(false);
      }
    }
  }, [loading, enqueueTrack]);

  // Reload automatically when user changes default radio source in Settings
  useEffect(() => {
    if (incomingSeed) return;
    if (loadedSourceRef.current === radioSource && itemsRef.current.length > 0) {
      return;
    }
    const initialSeed = modeRef.current === 'seed'
      ? seedRef.current ?? (activeTrack ? toRadioSeed(activeTrack) : null)
      : null;
    const initialMode: RadioMode = radioSource === 'qqmusic'
      ? 'taste'
      : modeRef.current === 'style' ? 'style' : initialSeed ? 'seed' : 'taste';
    void loadFreshFeed({
      nextSource: radioSource,
      nextMode: initialMode,
      nextSeed: initialMode === 'seed' ? initialSeed : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radioSource]);

  // Handle incoming "以此歌漫游" seed trigger (load quietly without cutting current playback)
  useEffect(() => {
    if (!incomingSeed) return;
    onConsumeIncomingSeed?.();
    void loadFreshFeed({
      nextSource: sourceRef.current,
      nextMode: 'seed',
      nextSeed: incomingSeed,
    });
  }, [incomingSeed, onConsumeIncomingSeed, loadFreshFeed]);

  // Sync active index ONLY when the player itself changes track (never fight manual browsing)
  useEffect(() => {
    const id = activeTrack?.canonicalId ?? null;
    if (!id || id === lastSyncedTrackIdRef.current) return;
    lastSyncedTrackIdRef.current = id;
    const idx = itemsRef.current.findIndex((x) => x.track.canonicalId === id);
    if (idx !== -1) {
      setActiveIndex(idx);
    }
  }, [activeTrack?.canonicalId]);

  // Auto-prefetch near end of queue
  useEffect(() => {
    if (items.length === 0) return;
    const remaining = items.length - 1 - activeIndex;
    if (remaining <= 3) {
      void appendMoreFeed();
    }
  }, [activeIndex, items.length, appendMoreFeed]);

  const currentItem = items[activeIndex] ?? null;
  const currentTrack = currentItem?.track ?? null;
  const isCurrentPlayingInPlayer =
    Boolean(currentTrack) &&
    activeTrack?.canonicalId === currentTrack?.canonicalId;
  const isCurrentSaved = currentTrack
    ? savedIds.has(currentTrack.canonicalId)
    : false;

  const isRadioDeckPlaying =
    ownsQueue &&
    isPlaying &&
    Boolean(activeTrack) &&
    items.some((x) => x.track.canonicalId === activeTrack?.canonicalId);

  const handleTogglePlay = useCallback(() => {
    if (!currentTrack) return;
    clearSettlePlayTimer();
    if (isCurrentPlayingInPlayer) {
      togglePlay();
    } else {
      playDeckAt(itemsRef.current, activeIndexRef.current);
    }
  }, [
    clearSettlePlayTimer,
    currentTrack,
    isCurrentPlayingInPlayer,
    togglePlay,
    playDeckAt,
  ]);

  const handleNextTrack = useCallback(() => {
    const deck = itemsRef.current;
    const nextIdx = activeIndexRef.current + 1;
    if (nextIdx < deck.length) {
      activeIndexRef.current = nextIdx;
      setActiveIndex(nextIdx);
      // Do not cut audio on the very first click; if already playing this deck, smoothly switch after user settles
      if (isRadioDeckPlaying) {
        scheduleSettlePlay(nextIdx, 700);
      }
    } else {
      void loadFreshFeed({
        nextSource: sourceRef.current,
        nextMode: modeRef.current,
        nextStyle: styleRef.current,
        nextSeed: seedRef.current,
      });
    }
  }, [isRadioDeckPlaying, scheduleSettlePlay, loadFreshFeed]);

  const handlePrevTrack = useCallback(() => {
    const prevIdx = activeIndexRef.current - 1;
    if (prevIdx >= 0) {
      activeIndexRef.current = prevIdx;
      setActiveIndex(prevIdx);
      if (isRadioDeckPlaying) {
        scheduleSettlePlay(prevIdx, 700);
      }
    }
  }, [isRadioDeckPlaying, scheduleSettlePlay]);

  const handleDislikeCurrent = useCallback(() => {
    const deck = itemsRef.current;
    const idx = activeIndexRef.current;
    const target = deck[idx];
    if (!target) return;

    clearSettlePlayTimer();
    // Remove skipped tracks from the playing radio queue as well as the visible deck.
    if (ownsQueue) {
      const queued = queue.findIndex((item) => item.canonicalId === target.track.canonicalId);
      if (queued >= 0) removeQueueItem(queued);
    }
    void api
      .dislikeRadioTrack({
        canonicalId: target.track.canonicalId,
        title: target.track.title,
        artists: target.track.artists,
      })
      .then(() => showToast(tr('已跳过「{0}」，后续不再推荐', target.track.title)))
      .catch(() => showToast(tr('已跳过，未能保存“不喜欢”偏好')));

    const nextDeck = deck.filter((_, i) => i !== idx);
    itemsRef.current = nextDeck;
    setItems(nextDeck);

    if (nextDeck.length === 0) {
      activeIndexRef.current = 0;
      setActiveIndex(0);
      void loadFreshFeed({
        nextSource: sourceRef.current,
        nextMode: modeRef.current,
        nextStyle: styleRef.current,
        nextSeed: seedRef.current,
      });
      return;
    }

    const nextIdx = Math.min(idx, nextDeck.length - 1);
    activeIndexRef.current = nextIdx;
    setActiveIndex(nextIdx);
  }, [
    queue,
    removeQueueItem,
    ownsQueue,
    clearSettlePlayTimer,
    loadFreshFeed,
    showToast,
  ]);

  const handleSelectSeedMode = useCallback(() => {
    const targetTrack = activeTrack ?? currentTrack;
    if (!targetTrack) {
      showToast(tr('先播放一首歌曲即可按当前曲目漫游'));
      return;
    }
    void loadFreshFeed({
      nextSource: sourceRef.current,
      nextMode: 'seed',
      nextSeed: toRadioSeed(targetTrack),
    });
  }, [activeTrack, currentTrack, loadFreshFeed, showToast]);

  const handleSelectTasteMode = useCallback(() => {
    void loadFreshFeed({
      nextSource: sourceRef.current,
      nextMode: 'taste',
      nextSeed: null,
    });
  }, [loadFreshFeed]);

  const handleSelectStyle = useCallback(
    (nextStyle: string) => {
      const trimmed = nextStyle.trim();
      if (!trimmed) return;
      setStyle(trimmed);
      void loadFreshFeed({
        nextSource: sourceRef.current,
        nextMode: 'style',
        nextStyle: trimmed,
      });
    },
    [loadFreshFeed],
  );

  // Keyboard shortcuts
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        handleNextTrack();
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        handlePrevTrack();
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        handleDislikeCurrent();
      } else if (e.key.toLowerCase() === 'f' && currentTrack) {
        e.preventDefault();
        onToggleSave(currentTrack);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shortcutsEnabled,
    handleNextTrack,
    handlePrevTrack,
    handleDislikeCurrent,
    currentTrack,
    onToggleSave,
  ]);

  const upcomingItems = items
    .slice(activeIndex + 1, activeIndex + 7)
    .map((item, i) => ({ item, index: activeIndex + 1 + i }));

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-transparent relative">
      {/* Clean Hark Top Bar */}
      <header
        className="relative z-10 m3-workspace-header m3-header-after-sidebar flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        <div className="flex items-center min-w-0">
          {!sidebarOpen && !compactMode && (
            <button
              type="button"
              onClick={onToggleSidebar}
              title={tr('展开侧栏 (⌘B)')}
              className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
            >
              <PanelLeft size={16} strokeWidth={1.85} />
            </button>
          )}
          {compactMode && onOpenPalette && (
            <button
              type="button"
              onClick={onOpenPalette}
              title={tr('全局搜索与命令 (⌘K)')}
              className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
            >
              <Search size={16} strokeWidth={1.85} />
            </button>
          )}
        </div>

        {compactMode && onSelectTopMode && (
          <HarkTopModeSwitcher
            showHubTab
            activeMode="hub"
            onSelectMode={onSelectTopMode}
          />
        )}

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenRadioSettings}
            title={tr('在设置中切换漫游音源（当前：{0}）', PROVIDER_UI_META[radioSource]?.name ?? radioSource)}
            className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag relative"
          >
            <Settings size={15} strokeWidth={1.85} />
            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[var(--card-solid)] ring-1 ring-[var(--border)] flex items-center justify-center">
              <ProviderIcon provider={radioSource} size={10} />
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              void loadFreshFeed({
                nextSource: radioSource,
                nextMode: mode,
                nextStyle: style,
                nextSeed: seed,
              })
            }
            disabled={loading}
            title={tr('换一批')}
            className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center disabled:opacity-45 cursor-pointer no-drag"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

      {/* Pure Minimalist Album Cover Stage */}
      <div className="flex-1 overflow-y-auto m3-no-scrollbar">
        <div className="max-w-[780px] mx-auto px-5 sm:px-6 pt-2 pb-12 flex flex-col items-center gap-6">
          {/* Quiet Mode Switcher (Current Song / My Taste / Style) */}
          <div className="w-full flex flex-col items-center gap-2.5">
            <div className="flex items-center justify-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={handleSelectSeedMode}
                className={`h-8 px-3.5 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer m3-press ${
                  mode === 'seed'
                    ? 'm3-hark-cta font-medium'
                    : 'm3-hark-action-btn text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <Disc3 size={12.5} />
                <span>{tr('当前歌曲')}</span>
              </button>

              <button
                type="button"
                onClick={handleSelectTasteMode}
                className={`h-8 px-3.5 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer m3-press ${
                  mode === 'taste'
                    ? 'm3-hark-cta font-medium'
                    : 'm3-hark-action-btn text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <Sparkles size={12.5} />
                <span>{tr('我的品味')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (mode !== 'style') {
                    handleSelectStyle(style);
                  }
                }}
                className={`h-8 px-3.5 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer m3-press ${
                  mode === 'style'
                    ? 'm3-hark-cta font-medium'
                    : 'm3-hark-action-btn text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <SlidersHorizontal size={12} />
                <span>{tr('风格')}</span>
              </button>
            </div>

            {mode === 'style' && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5 max-w-[660px]">
                {PRESET_STYLES.map((st) => {
                  const active = style === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleSelectStyle(st)}
                      className={`h-7 px-3 rounded-full text-[11.5px] cursor-pointer m3-press transition-colors ${
                        active
                          ? 'm3-hark-cta font-medium'
                          : 'm3-hark-action-btn text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {tr(st)}
                    </button>
                  );
                })}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (customStyleInput.trim()) {
                      handleSelectStyle(customStyleInput);
                      setCustomStyleInput('');
                    }
                  }}
                  className="inline-flex items-center"
                >
                  <input
                    type="text"
                    value={customStyleInput}
                    onChange={(e) => setCustomStyleInput(e.target.value)}
                    placeholder={tr('自定义风格…')}
                    className="h-7 w-32 px-3 rounded-full m3-hark-action-btn text-[11.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
                  />
                </form>
              </div>
            )}
          </div>

          {toast && (
            <div className="px-4 py-1.5 rounded-full m3-hark-panel text-[12px] text-[var(--foreground)] flex items-center gap-2">
              <span>{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {/* Clean Centered Album Cover + Typography + Controls */}
          {loading && !currentTrack ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3">
              <Loader2
                size={24}
                className="animate-spin text-[var(--muted-foreground)]"
              />
              <span className="text-[12.5px] text-[var(--muted-foreground)]">
                {tr('正在为你挑选曲目…')}
              </span>
            </div>
          ) : currentTrack && currentItem ? (
            <div className="w-full flex flex-col items-center gap-6 select-none">
              {/* Simple, Clean Album Artwork */}
              <div
                onClick={handleTogglePlay}
                className="relative w-[240px] h-[240px] sm:w-[292px] sm:h-[292px] rounded-[26px] overflow-hidden shadow-[0_26px_60px_-18px_rgba(0,0,0,0.45)] ring-1 ring-white/15 cursor-pointer group m3-cover"
              >
                <CoverArt
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  className="w-full h-full rounded-[26px] transition-transform duration-300 group-hover:scale-[1.02]"
                  iconSize={48}
                />

                <div className="absolute inset-0 bg-black/22 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <span className="w-14 h-14 rounded-full bg-black/55 backdrop-blur-md text-white flex items-center justify-center shadow-lg">
                    {isCurrentPlayingInPlayer && isPlaying ? (
                      <Pause size={22} fill="currentColor" />
                    ) : (
                      <Play size={22} fill="currentColor" className="ml-0.5" />
                    )}
                  </span>
                </div>

                {isCurrentPlayingInPlayer && isPlaying && (
                  <div className="absolute bottom-3 left-3 px-2 py-1 rounded-full bg-black/50 backdrop-blur-md pointer-events-none">
                    <span className="m3-eq" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                  </div>
                )}
              </div>

              {/* Clean Track Metadata */}
              <div className="w-full max-w-[480px] text-center space-y-2 px-2">
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--foreground)]/[0.07] text-[11px] text-[var(--muted-foreground)]">
                    <ProviderIcon
                      provider={currentItem.sourceProvider}
                      size={12}
                    />
                    <span>{tr(currentItem.reason ?? seedLabel ?? '私人漫游')}</span>
                  </span>

                  {currentTrack.sources.length > 1 &&
                    currentTrack.sources.map((v) => {
                      const isUsing =
                        isCurrentPlayingInPlayer &&
                        activeVariant?.provider === v.provider;
                      return (
                        <button
                          key={`${v.provider}_${v.providerTrackId}`}
                          type="button"
                          onClick={() => {
                            clearSettlePlayTimer();
                            if (isCurrentPlayingInPlayer) {
                              switchSource(v.provider);
                            } else {
                              playTrack(
                                currentTrack,
                                v.provider,
                                items.map((x) => x.track),
                                ownerRef.current,
                              );
                            }
                          }}
                          title={`${PROVIDER_UI_META[v.provider]?.name ?? v.provider} · ${playbackBadgeLabel(v)}`}
                          className={`h-5 px-2 rounded-full inline-flex items-center gap-1 text-[10px] font-mono cursor-pointer transition-colors ${
                            isUsing
                              ? 'bg-[var(--foreground)] text-[var(--background)] font-medium'
                              : 'bg-[var(--foreground)]/[0.07] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <ProviderIcon
                            provider={v.provider}
                            size={11}
                            colored={!isUsing}
                          />
                          <span>{playbackBadgeLabel(v)}</span>
                        </button>
                      );
                    })}
                </div>

                <div>
                  <h1 className="text-[24px] sm:text-[28px] font-semibold tracking-[-0.025em] text-[var(--foreground)] leading-snug line-clamp-2">
                    {currentTrack.title}
                  </h1>
                  <p className="text-[13.5px] text-[var(--muted-foreground)] mt-1 truncate">
                    {currentTrack.artists.join(' / ')}
                    {currentTrack.album ? ` · ${currentTrack.album}` : ''}
                  </p>
                </div>

                {/* Minimal Progress Bar (isolated from RadioView re-renders) */}
                <RadioProgressBar
                  isCurrentPlayingInPlayer={isCurrentPlayingInPlayer}
                  fallbackDurationMs={currentTrack.durationMs ?? 0}
                  onSeekTo={seekTo}
                />
              </div>

              {/* Minimal Hark Transport Controls */}
              <div className="flex flex-col sm:flex-row items-center gap-3 relative">
                <div className="m3-hark-panel rounded-full px-3 py-2 flex items-center gap-2 sm:gap-2.5">
                  <button
                    type="button"
                    onClick={handleDislikeCurrent}
                    title={tr('不喜欢并跳过 (X)')}
                    className="h-10 w-10 rounded-full hover:bg-[var(--foreground)]/[0.08] flex items-center justify-center text-[var(--muted-foreground)] hover:text-rose-400 cursor-pointer m3-press transition-colors"
                  >
                    <ThumbsDown size={15.5} />
                  </button>

                  <button
                    type="button"
                    onClick={handlePrevTrack}
                    disabled={activeIndex <= 0}
                    title={tr('上一首 (↑)')}
                    className="h-10 w-10 rounded-full hover:bg-[var(--foreground)]/[0.08] flex items-center justify-center text-[var(--foreground)] disabled:opacity-30 cursor-pointer m3-press transition-colors"
                  >
                    <SkipBack size={16.5} fill="currentColor" />
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    title={
                      isCurrentPlayingInPlayer && isPlaying ? tr('暂停') : tr('播放')
                    }
                    className="h-12 w-12 rounded-full m3-hark-cta shadow-md flex items-center justify-center cursor-pointer m3-press"
                  >
                    {isCurrentPlayingInPlayer && isPlaying ? (
                      <Pause size={19} fill="currentColor" />
                    ) : (
                      <Play size={19} fill="currentColor" className="ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleNextTrack}
                    title={tr('下一首 (↓)')}
                    className="h-10 w-10 rounded-full hover:bg-[var(--foreground)]/[0.08] flex items-center justify-center text-[var(--foreground)] cursor-pointer m3-press transition-colors"
                  >
                    <SkipForward size={16.5} fill="currentColor" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleSave(currentTrack)}
                    title={isCurrentSaved ? tr('取消收藏 (F)') : tr('红心收藏 (F)')}
                    className={`h-10 w-10 rounded-full hover:bg-[var(--foreground)]/[0.08] flex items-center justify-center cursor-pointer m3-press transition-colors ${
                      isCurrentSaved
                        ? 'text-rose-500'
                        : 'text-[var(--muted-foreground)] hover:text-rose-400'
                    }`}
                  >
                    <Heart
                      size={16.5}
                      fill={isCurrentSaved ? 'currentColor' : 'none'}
                    />
                  </button>
                </div>

                {/* Quiet Secondary Actions */}
                <div className="flex items-center gap-1.5 relative">
                  <button
                    type="button"
                    onClick={() =>
                      void loadFreshFeed({
                        nextSource: radioSource,
                        nextMode: 'seed',
                        nextSeed: toRadioSeed(currentTrack),
                      })
                    }
                    title={tr('以这首歌继续漫游')}
                    className="h-10 px-3.5 rounded-full m3-hark-action-btn text-[12px] text-[var(--foreground)] inline-flex items-center gap-1.5 cursor-pointer m3-press"
                  >
                    <Disc3 size={13.5} />
                    <span>{tr('以此歌漫游')}</span>
                  </button>

                  <div
                    className="relative"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setPlaylistMenuOpen((v) => !v)}
                      title={tr('加入歌单')}
                      className="h-10 w-10 rounded-full m3-hark-action-btn flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer m3-press"
                    >
                      <ListPlus size={15} />
                    </button>

                    {playlistMenuOpen && (
                      <div className="absolute right-0 bottom-12 z-40 w-48 rounded-2xl m3-hark-panel shadow-2xl p-1.5 border border-[var(--border)]">
                        <div className="px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]">
                          {tr('添加到歌单')}
                        </div>
                        {playlists.length === 0 ? (
                          <div className="px-2.5 py-2 text-[12px] text-[var(--muted-foreground)]">
                            {tr('暂无自建歌单')}
                          </div>
                        ) : (
                          playlists.map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => {
                                onAddToPlaylist(pl.id, currentTrack);
                                setJustAddedPlaylistId(pl.id);
                                showToast(tr('已添加到歌单「{0}」', pl.name));
                                setTimeout(() => {
                                  setJustAddedPlaylistId(null);
                                  setPlaylistMenuOpen(false);
                                }, 350);
                              }}
                              className="w-full px-2.5 py-1.5 rounded-xl text-left text-[12.5px] text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.08] flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="truncate">{pl.name}</span>
                              {justAddedPlaylistId === pl.id && (
                                <Check size={13} className="shrink-0" />
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onInspectTrack(currentTrack)}
                    title={tr('查看歌词与曲目档案')}
                    className="h-10 w-10 rounded-full m3-hark-action-btn flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer m3-press"
                  >
                    <FileText size={14.5} />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-20 text-center space-y-3">
              <Disc3
                size={28}
                className="mx-auto text-[var(--muted-foreground)] opacity-50"
              />
              <div className="text-[13.5px] text-[var(--muted-foreground)]">
                {error || tr('暂无漫游曲目')}
              </div>
              <button
                type="button"
                onClick={() =>
                  void loadFreshFeed({
                    nextSource: radioSource,
                    nextMode: mode,
                    nextStyle: style,
                    nextSeed: seed,
                    resetSeen: true,
                  })
                }
                className="h-9 px-5 rounded-full m3-hark-cta text-[13px] cursor-pointer m3-press"
              >
                {tr('重新加载')}
              </button>
              <button
                type="button"
                onClick={onOpenRadioSettings}
                className="ml-2 h-9 px-4 rounded-full m3-hark-action-btn text-[13px] cursor-pointer"
              >
                {tr('选择音源')}
              </button>
            </div>
          )}

          {/* Lightweight Upcoming Strip */}
          {upcomingItems.length > 0 && (
            <section className="@container w-full pt-2 space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 text-[12px] text-[var(--muted-foreground)]">
                  <span className="font-medium text-[var(--foreground)]">
                    {tr('即将播放')}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {trackCount(items.length - 1 - activeIndex)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void appendMoreFeed()}
                  disabled={prefetching}
                  className="h-7 px-3 rounded-full m3-hark-action-btn text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                >
                  {prefetching ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Plus size={11} />
                  )}
                  <span>{prefetching ? tr('加载中…') : tr('更多')}</span>
                </button>
              </div>

              <div className="m3-track-grid grid grid-cols-1 @min-[540px]:grid-cols-2 gap-x-4">
                {upcomingItems.map(({ item, index }) => {
                  const saved = savedIds.has(item.track.canonicalId);
                  return (
                    <ExpandableTrackRow
                      key={`${item.track.canonicalId}_${index}`}
                      track={item.track}
                      onClick={() => playDeckAt(items, index)}
                      className="group rounded-xl hover:bg-[var(--sidebar-row-hover)] p-2 flex items-center gap-2 cursor-pointer"
                    >
                      <CoverArt
                        src={item.track.coverUrl}
                        alt={item.track.title}
                        className="w-11 h-11 rounded-xl shrink-0"
                        iconSize={16}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-[var(--foreground)] m3-track-text">
                          {item.track.title}
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] m3-track-text mt-0.5">
                          {item.track.artists.join(' / ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSave(item.track);
                        }}
                        title={saved ? tr('取消收藏') : tr('收藏')}
                        className={`p-1.5 rounded-full cursor-pointer shrink-0 transition-opacity ${
                          saved
                            ? 'text-rose-500 opacity-100'
                            : 'text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--foreground)]'
                        }`}
                      >
                        <Heart
                          size={13}
                          fill={saved ? 'currentColor' : 'none'}
                        />
                      </button>
                    </ExpandableTrackRow>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
