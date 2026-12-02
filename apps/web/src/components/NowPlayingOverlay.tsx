import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  Check,
  ChevronDown,
  ExternalLink,
  Heart,
  Info,
  ListMusic,
  Loader2,
  Maximize2,
  MessageSquare,
  MessageSquareQuote,
  Minimize2,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CanonicalTrack,
  LyricBundle,
  PlayMode,
  ProviderId,
  SourceVariant,
  TrackDossier,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { PROVIDER_UI_META, formatDuration, proxyImageUrl } from '../lib/api';
import { useCoverPalette, type RgbColor } from '../lib/palette';
import { CoverArt } from './CoverArt';

type CiderLayoutStyle = 'split' | 'centered';
type CiderBgMode = 'mesh' | 'artwork' | 'solid';
type RightPane = 'lyrics' | 'queue' | 'info' | 'none';

interface ImmersivePrefs {
  layoutStyle: CiderLayoutStyle;
  bgMode: CiderBgMode;
  lyricsBlur: boolean;
  showOrig: boolean;
  showTrans: boolean;
  showRoma: boolean;
}

const IMMERSIVE_PREFS_KEY = 'm3-cider-immersive-prefs-v1';

const DEFAULT_PREFS: ImmersivePrefs = {
  layoutStyle: 'split',
  bgMode: 'mesh',
  lyricsBlur: true,
  showOrig: true,
  showTrans: true,
  showRoma: true,
};

function loadImmersivePrefs(): ImmersivePrefs {
  try {
    const raw = localStorage.getItem(IMMERSIVE_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ImmersivePrefs>;
    return {
      layoutStyle: parsed.layoutStyle === 'centered' ? 'centered' : 'split',
      bgMode:
        parsed.bgMode === 'artwork' || parsed.bgMode === 'solid'
          ? parsed.bgMode
          : 'mesh',
      lyricsBlur: typeof parsed.lyricsBlur === 'boolean' ? parsed.lyricsBlur : true,
      showOrig: typeof parsed.showOrig === 'boolean' ? parsed.showOrig : true,
      showTrans: typeof parsed.showTrans === 'boolean' ? parsed.showTrans : true,
      showRoma: typeof parsed.showRoma === 'boolean' ? parsed.showRoma : true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function rgbStr(c: RgbColor, alpha = 1): string {
  return alpha >= 1
    ? `rgb(${c.r}, ${c.g}, ${c.b})`
    : `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

function clampRatio(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function smoothScrollLyricsToElement(
  container: HTMLDivElement,
  el: HTMLElement,
  animRef: MutableRefObject<number | null>,
): void {
  if (animRef.current !== null) {
    cancelAnimationFrame(animRef.current);
    animRef.current = null;
  }

  const boxRect = container.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const targetTop = Math.max(
    0,
    container.scrollTop +
      (elRect.top - boxRect.top) -
      container.clientHeight * 0.34 +
      elRect.height * 0.35,
  );
  const startTop = container.scrollTop;
  const delta = targetTop - startTop;
  if (Math.abs(delta) < 1) {
    container.scrollTop = targetTop;
    return;
  }

  const duration = 520;
  const startTime = performance.now();

  const step = (now: number) => {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 5);
    container.scrollTop = startTop + delta * eased;
    if (progress < 1) {
      animRef.current = requestAnimationFrame(step);
    } else {
      animRef.current = null;
    }
  };

  animRef.current = requestAnimationFrame(step);
}

export function NowPlayingOverlay({
  open,
  compactMode = false,
  onClose,
  dossier,
  dossierLoading,
  onEnsureDossier,
  isSaved,
  onToggleSave,
  onAskAi,
}: {
  open: boolean;
  compactMode?: boolean;
  onClose: () => void;
  dossier: TrackDossier | null;
  dossierLoading: boolean;
  onEnsureDossier: (track: CanonicalTrack) => void;
  isSaved: boolean;
  onToggleSave: (track: CanonicalTrack) => void;
  onAskAi: (track: CanonicalTrack) => void;
}) {
  const {
    activeTrack,
    activeVariant,
    isPlaying,
    currentTimeMs,
    durationMs,
    volume,
    muted,
    playMode,
    queue,
    playTrack,
    switchSource,
    togglePlay,
    seekTo,
    setVolume,
    toggleMute,
    setPlayMode,
    nextTrack,
    prevTrack,
    removeQueueItem,
  } = usePlayer();

  const [prefs, setPrefs] = useState<ImmersivePrefs>(loadImmersivePrefs);
  const [rightPane, setRightPane] = useState<RightPane>('lyrics');
  const [selectedLyricId, setSelectedLyricId] = useState('');
  const [offsetMs, setOffsetMs] = useState(0);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [trackMenuOpen, setTrackMenuOpen] = useState(false);
  const [compactDeckOpen, setCompactDeckOpen] = useState(false);
  const [isIdle, setIsIdle] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [scrubHover, setScrubHover] = useState<{
    ratio: number;
    ms: number;
  } | null>(null);
  const [volDragging, setVolDragging] = useState(false);
  const [userScrollingLyrics, setUserScrollingLyrics] = useState(false);

  const lyricsContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const scrollAnimRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const userScrollTimerRef = useRef<number | null>(null);
  const scrubDraggingRef = useRef(false);
  const volDraggingRef = useRef(false);

  const lyricsList =
    dossier?.track.canonicalId === activeTrack?.canonicalId
      ? dossier?.lyrics ?? []
      : [];

  useEffect(() => {
    try {
      localStorage.setItem(IMMERSIVE_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage failure
    }
  }, [prefs]);

  useEffect(() => {
    if (!open || !compactMode) {
      setCompactDeckOpen(false);
    } else if (rightPane === 'none') {
      setRightPane('lyrics');
    }
  }, [open, compactMode, rightPane]);

  useEffect(() => {
    if (!open || !activeTrack) return;
    if (
      dossier?.track.canonicalId !== activeTrack.canonicalId &&
      !dossierLoading
    ) {
      onEnsureDossier(activeTrack);
    }
  }, [
    open,
    activeTrack,
    dossier?.track.canonicalId,
    dossierLoading,
    onEnsureDossier,
  ]);

  useEffect(() => {
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
    setOffsetMs(0);
    setSelectedLyricId(lyricsList[0]?.id ?? '');
    setUserScrollingLyrics(false);
    setScrubRatio(null);
    setScrubHover(null);
    setSettingsMenuOpen(false);
    setTrackMenuOpen(false);
    if (lyricsContainerRef.current) {
      lyricsContainerRef.current.scrollTop = 0;
    }
  }, [activeTrack?.canonicalId, lyricsList.length]);

  useEffect(() => {
    const syncFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    if (!open && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    if (!open) {
      setSettingsMenuOpen(false);
      setTrackMenuOpen(false);
      setIsIdle(false);
    }
  }, [open]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  // Close popovers before global Esc exits overlay; bind F for fullscreen
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        (settingsMenuOpen || trackMenuOpen || compactDeckOpen)
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setSettingsMenuOpen(false);
        setTrackMenuOpen(false);
        setCompactDeckOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, settingsMenuOpen, trackMenuOpen, compactDeckOpen, toggleFullscreen]);

  // Auto-hide top bar (and dim centered mini-dock) on inactivity
  const canAutoHideChrome =
    open &&
    isPlaying &&
    !settingsMenuOpen &&
    !trackMenuOpen &&
    !compactDeckOpen &&
    !(prefs.layoutStyle === 'split' && (rightPane === 'queue' || rightPane === 'info'));

  useEffect(() => {
    if (!canAutoHideChrome) {
      setIsIdle(false);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    const scheduleIdle = () => {
      setIsIdle(false);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        setIsIdle(true);
      }, 3500);
    };

    scheduleIdle();
    window.addEventListener('pointermove', scheduleIdle);
    window.addEventListener('pointerdown', scheduleIdle);
    window.addEventListener('keydown', scheduleIdle);
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      window.removeEventListener('pointermove', scheduleIdle);
      window.removeEventListener('pointerdown', scheduleIdle);
      window.removeEventListener('keydown', scheduleIdle);
    };
  }, [canAutoHideChrome]);

  // Dismiss popovers on outside click
  useEffect(() => {
    if (!settingsMenuOpen && !trackMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[data-cider-popover]') ||
        target?.closest('[data-cider-trigger]')
      ) {
        return;
      }
      setSettingsMenuOpen(false);
      setTrackMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [settingsMenuOpen, trackMenuOpen]);

  const activeBundle =
    lyricsList.find((l) => l.id === selectedLyricId) ?? lyricsList[0] ?? null;

  const adjustedMs = currentTimeMs + offsetMs;

  const activeLineIndex = useMemo(() => {
    if (!activeBundle?.synced) return -1;
    let idx = -1;
    for (let i = 0; i < activeBundle.lines.length; i += 1) {
      const t = activeBundle.lines[i].timeMs;
      if (t !== undefined && t <= adjustedMs) {
        idx = i;
      }
    }
    return idx;
  }, [activeBundle, adjustedMs]);

  const lyricsPaneActive =
    open &&
    (prefs.layoutStyle === 'centered' ||
      (prefs.layoutStyle === 'split' && rightPane === 'lyrics'));

  useEffect(() => {
    if (!lyricsPaneActive || userScrollingLyrics || activeLineIndex < 0) return;
    const container = lyricsContainerRef.current;
    const el = lineRefs.current[activeLineIndex];
    if (!container || !el) return;
    smoothScrollLyricsToElement(container, el, scrollAnimRef);
  }, [lyricsPaneActive, userScrollingLyrics, activeLineIndex, prefs.layoutStyle]);

  useEffect(() => {
    return () => {
      if (scrollAnimRef.current !== null) {
        cancelAnimationFrame(scrollAnimRef.current);
      }
      if (userScrollTimerRef.current !== null) {
        window.clearTimeout(userScrollTimerRef.current);
      }
    };
  }, []);

  const palette = useCoverPalette(activeTrack?.coverUrl);

  const handleManualLyricsScroll = useCallback(() => {
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
    setUserScrollingLyrics(true);
    if (userScrollTimerRef.current !== null) {
      window.clearTimeout(userScrollTimerRef.current);
    }
    userScrollTimerRef.current = window.setTimeout(() => {
      setUserScrollingLyrics(false);
    }, 4200);
  }, []);

  const snapBackToCurrentLyric = useCallback(() => {
    if (userScrollTimerRef.current !== null) {
      window.clearTimeout(userScrollTimerRef.current);
      userScrollTimerRef.current = null;
    }
    setUserScrollingLyrics(false);
    const container = lyricsContainerRef.current;
    const el = activeLineIndex >= 0 ? lineRefs.current[activeLineIndex] : null;
    if (container && el) {
      smoothScrollLyricsToElement(container, el, scrollAnimRef);
    }
  }, [activeLineIndex]);

  const seekFromLyric = useCallback(
    (ms: number) => {
      if (userScrollTimerRef.current !== null) {
        window.clearTimeout(userScrollTimerRef.current);
        userScrollTimerRef.current = null;
      }
      setUserScrollingLyrics(false);
      seekTo(ms);
    },
    [seekTo],
  );

  if (!open || !activeTrack) {
    return null;
  }

  const backdropUrl = proxyImageUrl(activeTrack.coverUrl);
  const activeMeta = activeVariant
    ? PROVIDER_UI_META[activeVariant.provider]
    : null;
  const matchingDossier =
    dossier?.track.canonicalId === activeTrack.canonicalId ? dossier : null;

  const mesh = palette?.mesh ?? [
    { r: 78, g: 82, b: 148 },
    { r: 52, g: 98, b: 136 },
    { r: 108, g: 64, b: 132 },
    { r: 44, g: 76, b: 112 },
  ];
  const primaryColor = palette?.primary ?? mesh[0];
  const baseDarkColor = palette?.baseDark
    ? rgbStr(palette.baseDark)
    : '#0c0c10';

  const bpmScale = matchingDossier?.bpm
    ? Math.min(1.55, Math.max(0.65, matchingDossier.bpm / 110))
    : 1;

  const coverShadowStyle = isPlaying
    ? {
        boxShadow: `0 28px 72px -12px ${rgbStr(primaryColor, 0.56)}, 0 14px 34px -8px rgba(0, 0, 0, 0.72)`,
      }
    : {
        boxShadow: `0 18px 46px -14px ${rgbStr(primaryColor, 0.34)}, 0 10px 24px -8px rgba(0, 0, 0, 0.65)`,
      };

  const displayCurrentMs =
    scrubRatio !== null && durationMs > 0
      ? Math.round(scrubRatio * durationMs)
      : currentTimeMs;
  const pct =
    scrubRatio !== null
      ? scrubRatio * 100
      : durationMs > 0
        ? Math.min(100, Math.max(0, (currentTimeMs / durationMs) * 100))
        : 0;
  const remainingMs =
    durationMs > 0 ? Math.max(0, durationMs - displayCurrentMs) : 0;

  const effectiveVol = muted ? 0 : volume;
  const VolIcon =
    effectiveVol <= 0.01 ? VolumeX : effectiveVol < 0.5 ? Volume1 : Volume2;

  const isShuffle = playMode === 'shuffle';
  const isRepeat = playMode === 'repeat-all' || playMode === 'repeat-one';
  const RepeatIcon = playMode === 'repeat-one' ? Repeat1 : Repeat;

  const toggleShuffle = () => {
    setPlayMode(isShuffle ? 'order' : 'shuffle');
  };

  const cycleRepeat = () => {
    const nextMode: Record<PlayMode, PlayMode> = {
      order: 'repeat-all',
      shuffle: 'repeat-all',
      'repeat-all': 'repeat-one',
      'repeat-one': 'order',
    };
    setPlayMode(nextMode[playMode]);
  };

  const ratioFromPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clampRatio((e.clientX - rect.left) / rect.width);
  };

  const handleScrubPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (durationMs <= 0) return;
    const ratio = ratioFromPointer(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubDraggingRef.current = true;
    setScrubRatio(ratio);
    setScrubHover({ ratio, ms: Math.round(ratio * durationMs) });
  };

  const handleScrubPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (durationMs <= 0) return;
    const ratio = ratioFromPointer(e);
    const ms = Math.round(ratio * durationMs);
    if (scrubDraggingRef.current) {
      setScrubRatio(ratio);
    }
    setScrubHover({ ratio, ms });
  };

  const handleScrubPointerEnd = (
    e: ReactPointerEvent<HTMLDivElement>,
    commit: boolean,
  ) => {
    if (!scrubDraggingRef.current) return;
    scrubDraggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (commit && durationMs > 0) {
      const ratio = ratioFromPointer(e);
      seekTo(Math.round(ratio * durationMs));
    }
    setScrubRatio(null);
  };

  const handleVolumePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ratio = ratioFromPointer(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    volDraggingRef.current = true;
    setVolDragging(true);
    setVolume(ratio);
  };

  const handleVolumePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!volDraggingRef.current) return;
    setVolume(ratioFromPointer(e));
  };

  const handleVolumePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!volDraggingRef.current) return;
    volDraggingRef.current = false;
    setVolDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const toggleSplitPane = (pane: Exclude<RightPane, 'none'>) => {
    setSettingsMenuOpen(false);
    setTrackMenuOpen(false);
    setRightPane((cur) => (cur === pane ? 'none' : pane));
  };

  const pausedAnimClass = !isPlaying ? 'm3-cider-paused' : '';
  const hasRightStage =
    prefs.layoutStyle === 'split' && rightPane !== 'none';
  const qualityBadgeText =
    activeVariant?.qualityLabel || activeMeta?.name || '';

  return (
    <div
      style={{ backgroundColor: baseDarkColor }}
      className="fixed inset-0 z-40 text-white flex flex-col overflow-hidden m3-cider-stage-enter select-none transition-colors duration-700"
    >
      {/* Living Fluid Aurora Backdrop (Cider Sonoma Engine) */}
      <div
        aria-hidden="true"
        style={{ ['--cider-bpm-scale' as string]: String(bpmScale) }}
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        {prefs.bgMode === 'mesh' && (
          <>
            <div
              style={{
                background: `radial-gradient(circle at center, ${rgbStr(mesh[0], 0.85)} 0%, ${rgbStr(mesh[0], 0.32)} 42%, transparent 70%)`,
              }}
              className={`absolute -top-[34%] -left-[22%] w-[82vw] h-[82vw] max-w-[1150px] max-h-[1150px] rounded-full blur-[110px] opacity-80 m3-cider-orb-1 ${pausedAnimClass}`}
            />
            <div
              style={{
                background: `radial-gradient(circle at center, ${rgbStr(mesh[1], 0.82)} 0%, ${rgbStr(mesh[1], 0.28)} 44%, transparent 72%)`,
              }}
              className={`absolute -top-[24%] -right-[24%] w-[78vw] h-[78vw] max-w-[1080px] max-h-[1080px] rounded-full blur-[115px] opacity-75 m3-cider-orb-2 ${pausedAnimClass}`}
            />
            <div
              style={{
                background: `radial-gradient(circle at center, ${rgbStr(mesh[2], 0.78)} 0%, ${rgbStr(mesh[2], 0.25)} 45%, transparent 72%)`,
              }}
              className={`absolute -bottom-[32%] -left-[18%] w-[76vw] h-[76vw] max-w-[1060px] max-h-[1060px] rounded-full blur-[120px] opacity-75 m3-cider-orb-3 ${pausedAnimClass}`}
            />
            <div
              style={{
                background: `radial-gradient(circle at center, ${rgbStr(mesh[3], 0.78)} 0%, ${rgbStr(mesh[3], 0.25)} 45%, transparent 72%)`,
              }}
              className={`absolute -bottom-[30%] -right-[20%] w-[80vw] h-[80vw] max-w-[1120px] max-h-[1120px] rounded-full blur-[120px] opacity-75 m3-cider-orb-4 ${pausedAnimClass}`}
            />
            {backdropUrl && (
              <>
                <img
                  src={backdropUrl}
                  alt=""
                  className={`absolute -inset-[18%] w-[136%] h-[136%] object-cover mix-blend-soft-light m3-cider-art-blur-a transition-opacity duration-700 ${
                    isPlaying ? 'opacity-[0.36]' : 'opacity-[0.24]'
                  } ${pausedAnimClass}`}
                />
                <img
                  src={backdropUrl}
                  alt=""
                  className={`absolute -inset-[18%] w-[136%] h-[136%] object-cover mix-blend-soft-light m3-cider-art-blur-b transition-opacity duration-700 ${
                    isPlaying ? 'opacity-[0.26]' : 'opacity-[0.16]'
                  } ${pausedAnimClass}`}
                />
              </>
            )}
            <div
              style={{
                background:
                  'radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.46) 100%)',
              }}
              className="absolute inset-0"
            />
          </>
        )}

        {prefs.bgMode === 'artwork' && (
          <>
            {backdropUrl && (
              <img
                src={backdropUrl}
                alt=""
                className="absolute -inset-[14%] w-[128%] h-[128%] object-cover scale-110 blur-[64px] saturate-[1.55] brightness-[0.58] transition-all duration-700"
              />
            )}
            <div
              style={{
                background:
                  'radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0.08) 0%, rgba(0,0,0,0.52) 100%)',
              }}
              className="absolute inset-0"
            />
          </>
        )}

        {prefs.bgMode === 'solid' && (
          <div
            style={{
              background: `radial-gradient(ellipse 85% 65% at 35% 15%, ${rgbStr(primaryColor, 0.18)} 0%, transparent 70%)`,
            }}
            className="absolute inset-0"
          />
        )}

        <div className="m3-cider-grain absolute inset-0" />
      </div>

      {/* Minimal Auto-Hiding Top Chrome (No Tabs, No Pills) */}
      <header
        style={{
          paddingRight: 'max(1.25rem, var(--workspace-native-controls-inset))',
        }}
        className={`absolute top-0 inset-x-0 z-20 h-14 px-5 flex items-center justify-between drag-region transition-opacity duration-500 ${
          isIdle ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        <div className="flex items-center gap-1.5 no-drag">
          <button
            type="button"
            onClick={onClose}
            title="退出沉浸模式 (Esc)"
            className="h-9 w-9 rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
          >
            <ChevronDown size={20} />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? '退出全屏 (F)' : '全屏 (F)'}
            className="h-9 w-9 rounded-full flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>

        <div aria-hidden="true" />
      </header>

      {/* Main Immersive Stage */}
      {compactMode || prefs.layoutStyle === 'split' ? (
        <div className="relative z-10 h-full w-full flex items-center justify-center px-6 sm:px-10 lg:px-14 xl:px-20">
          {/* Compact Mode Backdrop when Floating Deck Card is Expanded */}
          {compactMode && compactDeckOpen && (
            <div
              aria-hidden="true"
              onClick={() => {
                setCompactDeckOpen(false);
                setTrackMenuOpen(false);
                setSettingsMenuOpen(false);
              }}
              className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[3px] transition-opacity"
            />
          )}

          <div
            className={`w-full max-w-[1440px] h-full flex flex-col lg:flex-row items-center justify-center transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              hasRightStage && !compactMode ? 'gap-8 lg:gap-16 xl:gap-24' : 'gap-0'
            }`}
          >
            {/* Left Player Deck (Wide Split Column OR Compact Expandable Card above Bottom-Right Orb) */}
            {(!compactMode || compactDeckOpen) && (
            <div
              className={
                compactMode
                  ? 'fixed bottom-22 right-5 left-5 sm:left-auto sm:w-[348px] max-h-[calc(100dvh-116px)] overflow-y-auto m3-no-scrollbar z-40 rounded-[22px] m3-cider-popover p-5 flex flex-col items-start m3-stage-enter'
                  : `shrink-0 flex flex-col items-center lg:items-start transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      hasRightStage
                        ? 'w-[min(82vw,340px)] sm:w-[min(42vh,380px)] lg:w-[clamp(300px,33vw,430px)] lg:max-w-[46vh]'
                        : 'w-[min(86vw,400px)] sm:w-[min(48vh,450px)] lg:w-[clamp(340px,38vw,480px)] lg:max-w-[50vh]'
                    }`
              }
            >
              {/* Borderless Artwork with Specular Rim + Play/Pause Spring */}
              <div
                style={coverShadowStyle}
                className={`relative w-full aspect-square rounded-[14px] overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.34,1.35,0.64,1)] ${
                  isPlaying ? 'scale-100' : 'scale-[0.87] opacity-95'
                }`}
              >
                <CoverArt
                  src={activeTrack.coverUrl}
                  alt={activeTrack.title}
                  borderless
                  className="w-full h-full rounded-[14px]"
                  iconSize={56}
                />
                <div className="pointer-events-none absolute inset-0 rounded-[14px] ring-1 ring-inset ring-white/15" />
              </div>

              {/* Metadata + Favorite + Overflow Menu */}
              <div className="relative mt-6 w-full flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 text-left">
                  <h1 className="text-[20px] xl:text-[22px] font-bold tracking-[-0.015em] text-white truncate leading-tight">
                    {activeTrack.title}
                  </h1>
                  <p className="text-[15px] font-medium text-white/62 truncate mt-1">
                    {activeTrack.artists.join(' / ')}
                    {activeTrack.album ? ` · ${activeTrack.album}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleSave(activeTrack)}
                    title={isSaved ? '取消收藏' : '收藏'}
                    className={`h-8 w-8 rounded-full flex items-center justify-center hover:bg-white/12 cursor-pointer transition-colors ${
                      isSaved
                        ? 'text-rose-400'
                        : 'text-white/55 hover:text-white'
                    }`}
                  >
                    <Heart size={18} fill={isSaved ? 'currentColor' : 'none'} />
                  </button>

                  <button
                    type="button"
                    data-cider-trigger
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      setTrackMenuOpen((v) => !v);
                    }}
                    title="更多操作与音源"
                    className={`h-8 w-8 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                      trackMenuOpen
                        ? 'bg-white/22 text-white'
                        : 'bg-white/10 hover:bg-white/18 text-white/85'
                    }`}
                  >
                    <MoreHorizontal size={17} />
                  </button>
                </div>

                {trackMenuOpen && (
                  <CiderTrackOverflowMenu
                    activeTrack={activeTrack}
                    activeVariant={activeVariant}
                    onClose={() => setTrackMenuOpen(false)}
                    onAskAi={() => {
                      onClose();
                      onAskAi(activeTrack);
                    }}
                    onOpenInfo={() => {
                      setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                      setRightPane('info');
                      setTrackMenuOpen(false);
                    }}
                    onSwitchSource={(provider) => {
                      switchSource(provider);
                      setTrackMenuOpen(false);
                    }}
                  />
                )}
              </div>

              {/* Pointer-Draggable Elastic Apple/Cider Scrubber */}
              <div className="w-full mt-5">
                <div
                  onPointerDown={handleScrubPointerDown}
                  onPointerMove={handleScrubPointerMove}
                  onPointerUp={(e) => handleScrubPointerEnd(e, true)}
                  onPointerCancel={(e) => handleScrubPointerEnd(e, false)}
                  onPointerLeave={() => {
                    if (!scrubDraggingRef.current) setScrubHover(null);
                  }}
                  className="relative h-5 flex items-center cursor-pointer group/scrub touch-none"
                >
                  {scrubHover && durationMs > 0 && (
                    <div
                      style={{
                        left: `${Math.min(95, Math.max(5, scrubHover.ratio * 100))}%`,
                      }}
                      className="pointer-events-none absolute -top-5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/55 backdrop-blur-md text-white/95 font-mono text-[10px] tabular-nums"
                    >
                      {formatDuration(scrubHover.ms)}
                    </div>
                  )}
                  <div
                    className={`w-full rounded-full bg-white/20 overflow-hidden transition-[height] duration-150 ${
                      scrubRatio !== null
                        ? 'h-[9px]'
                        : 'h-[5px] group-hover/scrub:h-[9px]'
                    }`}
                  >
                    <div
                      className="h-full bg-white/90 rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="mt-1.5 grid grid-cols-[1fr_auto_1fr] items-center text-[11px] font-medium tabular-nums text-white/48">
                  <span className="text-left">
                    {formatDuration(displayCurrentMs)}
                  </span>
                  {qualityBadgeText ? (
                    <button
                      type="button"
                      data-cider-trigger
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        setTrackMenuOpen((v) => !v);
                      }}
                      className="uppercase tracking-[0.06em] text-[10px] text-white/42 hover:text-white/75 transition-colors cursor-pointer truncate max-w-[140px]"
                    >
                      {qualityBadgeText}
                    </button>
                  ) : (
                    <span />
                  )}
                  <span className="text-right">
                    {durationMs > 0 ? `-${formatDuration(remainingMs)}` : '--:--'}
                  </span>
                </div>
              </div>

              {/* Authentic Cider Bare Transport Deck */}
              <div className="w-full mt-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={toggleShuffle}
                  title={isShuffle ? '关闭随机播放' : '随机播放'}
                  className={`relative h-9 w-9 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    isShuffle
                      ? 'text-white'
                      : 'text-white/38 hover:text-white/80'
                  }`}
                >
                  <Shuffle size={16} />
                  {isShuffle && (
                    <span className="absolute bottom-1 w-1 h-1 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]" />
                  )}
                </button>

                <div className="flex items-center gap-5 sm:gap-7">
                  <button
                    type="button"
                    onClick={prevTrack}
                    disabled={queue.length === 0}
                    title="上一首"
                    className="h-11 w-11 rounded-full flex items-center justify-center text-white/88 hover:text-white hover:bg-white/10 active:scale-90 disabled:opacity-25 cursor-pointer transition-all"
                  >
                    <SkipBack size={25} fill="currentColor" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlay}
                    title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
                    className="h-14 w-14 rounded-full flex items-center justify-center text-white hover:bg-white/10 active:scale-90 cursor-pointer transition-all"
                  >
                    {isPlaying ? (
                      <Pause size={36} fill="currentColor" />
                    ) : (
                      <Play size={36} fill="currentColor" className="ml-1" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={nextTrack}
                    disabled={queue.length === 0}
                    title="下一首"
                    className="h-11 w-11 rounded-full flex items-center justify-center text-white/88 hover:text-white hover:bg-white/10 active:scale-90 disabled:opacity-25 cursor-pointer transition-all"
                  >
                    <SkipForward size={25} fill="currentColor" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={cycleRepeat}
                  title={
                    playMode === 'repeat-one'
                      ? '单曲循环'
                      : playMode === 'repeat-all'
                        ? '列表循环'
                        : '开启循环播放'
                  }
                  className={`relative h-9 w-9 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    isRepeat
                      ? 'text-white'
                      : 'text-white/38 hover:text-white/80'
                  }`}
                >
                  <RepeatIcon size={16} />
                  {isRepeat && (
                    <span className="absolute bottom-1 w-1 h-1 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]" />
                  )}
                </button>
              </div>

              {/* Elastic Volume Bar */}
              <div className="w-full mt-3.5 flex items-center gap-3 text-white/46">
                <button
                  type="button"
                  onClick={toggleMute}
                  title={muted ? '取消静音 (M)' : '静音 (M)'}
                  className="p-1 hover:text-white cursor-pointer transition-colors shrink-0"
                >
                  <VolIcon size={14} />
                </button>

                <div
                  onPointerDown={handleVolumePointerDown}
                  onPointerMove={handleVolumePointerMove}
                  onPointerUp={handleVolumePointerEnd}
                  onPointerCancel={handleVolumePointerEnd}
                  className="relative flex-1 h-5 flex items-center cursor-pointer group/vol touch-none"
                >
                  <div
                    className={`w-full rounded-full bg-white/20 overflow-hidden transition-[height] duration-150 ${
                      volDragging ? 'h-[7px]' : 'h-[4px] group-hover/vol:h-[7px]'
                    }`}
                  >
                    <div
                      className="h-full bg-white/85 rounded-full"
                      style={{ width: `${Math.round(effectiveVol * 100)}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setVolume(1)}
                  title="最大音量"
                  className="p-1 text-white/35 hover:text-white cursor-pointer transition-colors shrink-0"
                >
                  <Volume2 size={14} />
                </button>
              </div>

              {/* Bottom Cider Utility Icon Bar */}
              <div className="relative mt-5 w-full flex items-center justify-center gap-5">
                <button
                  type="button"
                  onClick={() => toggleSplitPane('lyrics')}
                  title="歌词"
                  className={`h-9 w-9 rounded-lg flex items-center justify-center cursor-pointer transition-all ${
                    rightPane === 'lyrics'
                      ? 'bg-white/16 text-white'
                      : 'text-white/44 hover:text-white/90 hover:bg-white/8'
                  }`}
                >
                  <MessageSquareQuote size={17} />
                </button>

                <button
                  type="button"
                  onClick={() => toggleSplitPane('queue')}
                  title="播放队列"
                  className={`h-9 w-9 rounded-lg flex items-center justify-center cursor-pointer transition-all ${
                    rightPane === 'queue'
                      ? 'bg-white/16 text-white'
                      : 'text-white/44 hover:text-white/90 hover:bg-white/8'
                  }`}
                >
                  <ListMusic size={17} />
                </button>

                <button
                  type="button"
                  onClick={() => toggleSplitPane('info')}
                  title="歌曲信息与制作"
                  className={`h-9 w-9 rounded-lg flex items-center justify-center cursor-pointer transition-all ${
                    rightPane === 'info'
                      ? 'bg-white/16 text-white'
                      : 'text-white/44 hover:text-white/90 hover:bg-white/8'
                  }`}
                >
                  <Info size={17} />
                </button>

                <button
                  type="button"
                  data-cider-trigger
                  onClick={() => {
                    setTrackMenuOpen(false);
                    setSettingsMenuOpen((v) => !v);
                  }}
                  title="沉浸视图设置"
                  className={`h-9 w-9 rounded-lg flex items-center justify-center cursor-pointer transition-all ${
                    settingsMenuOpen
                      ? 'bg-white/16 text-white'
                      : 'text-white/44 hover:text-white/90 hover:bg-white/8'
                  }`}
                >
                  <SlidersHorizontal size={17} />
                </button>

                {settingsMenuOpen && (
                  <CiderSettingsPopover
                    prefs={prefs}
                    rightPane={rightPane}
                    lyricsList={lyricsList}
                    activeBundle={activeBundle}
                    offsetMs={offsetMs}
                    onSelectLayout={(mode) => {
                      if (mode === 'split') {
                        setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                        setRightPane((cur) => (cur === 'none' ? 'lyrics' : cur));
                      } else if (mode === 'centered') {
                        setPrefs((p) => ({ ...p, layoutStyle: 'centered' }));
                      } else {
                        setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                        setRightPane('none');
                      }
                    }}
                    onSelectBg={(bgMode) =>
                      setPrefs((p) => ({ ...p, bgMode }))
                    }
                    onToggleBlur={() =>
                      setPrefs((p) => ({ ...p, lyricsBlur: !p.lyricsBlur }))
                    }
                    onSelectLyricId={setSelectedLyricId}
                    onToggleOrig={() =>
                      setPrefs((p) => ({ ...p, showOrig: !p.showOrig }))
                    }
                    onToggleTrans={() =>
                      setPrefs((p) => ({ ...p, showTrans: !p.showTrans }))
                    }
                    onToggleRoma={() =>
                      setPrefs((p) => ({ ...p, showRoma: !p.showRoma }))
                    }
                    onAdjustOffset={(delta) =>
                      setOffsetMs((v) => (delta === 0 ? 0 : v + delta))
                    }
                  />
                )}
              </div>
            </div>
            )}

            {/* Right Full-Height Dynamic Stage (Compact Mode defaults to Pure Full-Screen Lyrics) */}
            {(rightPane === 'lyrics' || (compactMode && rightPane === 'none')) && (
              <div className="h-full flex-1 min-w-0 w-full max-w-[680px]">
                <CiderLyricsStage
                  align={compactMode ? 'center' : 'left'}
                  prefs={prefs}
                  activeTrack={activeTrack}
                  activeBundle={activeBundle}
                  activeLineIndex={activeLineIndex}
                  adjustedMs={adjustedMs}
                  offsetMs={offsetMs}
                  isPlaying={isPlaying}
                  dossierLoading={dossierLoading}
                  userScrollingLyrics={userScrollingLyrics}
                  lyricsContainerRef={lyricsContainerRef}
                  lineRefs={lineRefs}
                  onWheelOrTouch={handleManualLyricsScroll}
                  onSnapBack={snapBackToCurrentLyric}
                  onSeekTo={seekFromLyric}
                  emptyAction={
                    <button
                      type="button"
                      onClick={() => setRightPane('info')}
                      className="mt-4 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/18 text-xs font-medium text-white/80 cursor-pointer transition-colors"
                    >
                      查看歌曲信息与制作
                    </button>
                  }
                />
              </div>
            )}

            {rightPane === 'queue' && (
              <div className="h-full flex-1 min-w-0 w-full max-w-[540px] pt-16 pb-10 flex flex-col">
                <div className="pb-4 flex items-baseline justify-between shrink-0">
                  <h2 className="text-[22px] font-bold tracking-tight text-white">
                    接下来播放
                  </h2>
                  <span className="text-xs font-medium text-white/45 tabular-nums">
                    {queue.length} 首
                  </span>
                </div>

                {queue.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-sm text-white/45">
                    播放队列为空
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto pr-1 space-y-1">
                    {queue.map((item, idx) => {
                      const isCur = item.canonicalId === activeTrack.canonicalId;
                      return (
                        <div
                          key={`${item.canonicalId}_${idx}`}
                          onClick={() => playTrack(item, undefined, queue)}
                          className={`group h-[58px] px-3 rounded-xl flex items-center gap-3.5 cursor-pointer transition-colors ${
                            isCur ? 'bg-white/14' : 'hover:bg-white/8'
                          }`}
                        >
                          <div className="relative w-11 h-11 shrink-0">
                            <CoverArt
                              src={item.coverUrl}
                              alt={item.title}
                              borderless
                              className="w-11 h-11 rounded-lg"
                              iconSize={16}
                            />
                            {isCur && isPlaying && (
                              <div className="absolute inset-0 rounded-lg bg-black/48 flex items-center justify-center">
                                <span className="m3-eq" aria-hidden="true">
                                  <span />
                                  <span />
                                  <span />
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-[14px] font-semibold truncate ${
                                isCur ? 'text-white' : 'text-white/90'
                              }`}
                            >
                              {item.title}
                            </div>
                            <div className="text-[12.5px] text-white/55 truncate mt-0.5">
                              {item.artists.join(' / ')}
                            </div>
                          </div>

                          <span className="text-xs font-medium text-white/42 tabular-nums shrink-0">
                            {formatDuration(item.durationMs)}
                          </span>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeQueueItem(idx);
                            }}
                            title="移出队列"
                            className="p-1.5 rounded-md opacity-0 group-hover:opacity-100 text-white/50 hover:text-rose-300 cursor-pointer transition-opacity"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {rightPane === 'info' && (
              <div className="h-full flex-1 min-w-0 w-full max-w-[560px] pt-16 pb-10 overflow-y-auto pr-1 space-y-7">
                <CiderTrackInfoStage
                  activeTrack={activeTrack}
                  activeVariant={activeVariant}
                  matchingDossier={matchingDossier}
                  switchSource={switchSource}
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Centered Cinema Lyrics Mode + Floating Glass Mini-Dock */
        <div className="relative z-10 h-full w-full flex flex-col">
          <div className="flex-1 min-h-0 max-w-4xl w-full mx-auto px-6">
            <CiderLyricsStage
              align="center"
              prefs={prefs}
              activeTrack={activeTrack}
              activeBundle={activeBundle}
              activeLineIndex={activeLineIndex}
              adjustedMs={adjustedMs}
              offsetMs={offsetMs}
              isPlaying={isPlaying}
              dossierLoading={dossierLoading}
              userScrollingLyrics={userScrollingLyrics}
              lyricsContainerRef={lyricsContainerRef}
              lineRefs={lineRefs}
              onWheelOrTouch={handleManualLyricsScroll}
              onSnapBack={snapBackToCurrentLyric}
              onSeekTo={seekFromLyric}
              emptyAction={
                <button
                  type="button"
                  onClick={() => {
                    setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                    setRightPane('info');
                  }}
                  className="mt-4 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/18 text-xs font-medium text-white/80 cursor-pointer transition-colors"
                >
                  切回分栏查看详情
                </button>
              }
            />
          </div>

          <div
            className={`m3-cider-mini-dock fixed bottom-6 left-1/2 -translate-x-1/2 z-20 w-[min(92vw,720px)] px-4 py-3 rounded-2xl transition-opacity duration-500 ${
              isIdle
                ? 'opacity-30 hover:opacity-100 focus-within:opacity-100'
                : 'opacity-100'
            }`}
          >
            <div className="relative flex items-center justify-between gap-4">
              {/* Left: Mini Cover + Meta + Favorite */}
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <CoverArt
                  src={activeTrack.coverUrl}
                  alt={activeTrack.title}
                  borderless
                  className="w-11 h-11 rounded-lg"
                  iconSize={18}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-white truncate">
                    {activeTrack.title}
                  </div>
                  <div className="text-[11.5px] text-white/58 truncate">
                    {activeTrack.artists.join(' / ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleSave(activeTrack)}
                  title={isSaved ? '取消收藏' : '收藏'}
                  className={`h-8 w-8 rounded-full flex items-center justify-center hover:bg-white/10 cursor-pointer shrink-0 transition-colors ${
                    isSaved
                      ? 'text-rose-400'
                      : 'text-white/50 hover:text-white'
                  }`}
                >
                  <Heart size={15} fill={isSaved ? 'currentColor' : 'none'} />
                </button>
              </div>

              {/* Center: Bare Controls + Inline Scrubber */}
              <div className="flex-1 max-w-[260px] flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={prevTrack}
                    disabled={queue.length === 0}
                    className="h-8 w-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-25 cursor-pointer transition-all"
                  >
                    <SkipBack size={18} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="h-9 w-9 rounded-full flex items-center justify-center text-white hover:bg-white/10 active:scale-90 cursor-pointer transition-all"
                  >
                    {isPlaying ? (
                      <Pause size={24} fill="currentColor" />
                    ) : (
                      <Play size={24} fill="currentColor" className="ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={nextTrack}
                    disabled={queue.length === 0}
                    className="h-8 w-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-25 cursor-pointer transition-all"
                  >
                    <SkipForward size={18} fill="currentColor" />
                  </button>
                </div>

                <div className="w-full flex items-center gap-2 text-[10px] font-medium tabular-nums text-white/48">
                  <span className="shrink-0">
                    {formatDuration(displayCurrentMs)}
                  </span>
                  <div
                    onPointerDown={handleScrubPointerDown}
                    onPointerMove={handleScrubPointerMove}
                    onPointerUp={(e) => handleScrubPointerEnd(e, true)}
                    onPointerCancel={(e) => handleScrubPointerEnd(e, false)}
                    className="relative flex-1 h-4 flex items-center cursor-pointer group/miniscrub touch-none"
                  >
                    <div
                      className={`w-full rounded-full bg-white/20 overflow-hidden transition-[height] duration-150 ${
                        scrubRatio !== null
                          ? 'h-[6px]'
                          : 'h-[3.5px] group-hover/miniscrub:h-[6px]'
                      }`}
                    >
                      <div
                        className="h-full bg-white/90 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <span className="shrink-0">
                    {durationMs > 0 ? `-${formatDuration(remainingMs)}` : '--:--'}
                  </span>
                </div>
              </div>

              {/* Right: Queue & Settings */}
              <div className="flex items-center justify-end gap-1.5 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsMenuOpen(false);
                    setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                    setRightPane('queue');
                  }}
                  title="切换分栏队列"
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
                >
                  <ListMusic size={16} />
                </button>

                <button
                  type="button"
                  data-cider-trigger
                  onClick={() => setSettingsMenuOpen((v) => !v)}
                  title="沉浸视图设置"
                  className={`h-8 w-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                    settingsMenuOpen
                      ? 'bg-white/18 text-white'
                      : 'text-white/55 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <SlidersHorizontal size={16} />
                </button>
              </div>

              {settingsMenuOpen && (
                <CiderSettingsPopover
                  alignRight
                  prefs={prefs}
                  rightPane={rightPane}
                  lyricsList={lyricsList}
                  activeBundle={activeBundle}
                  offsetMs={offsetMs}
                  onSelectLayout={(mode) => {
                    if (mode === 'split') {
                      setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                      setRightPane((cur) => (cur === 'none' ? 'lyrics' : cur));
                    } else if (mode === 'centered') {
                      setPrefs((p) => ({ ...p, layoutStyle: 'centered' }));
                    } else {
                      setPrefs((p) => ({ ...p, layoutStyle: 'split' }));
                      setRightPane('none');
                    }
                  }}
                  onSelectBg={(bgMode) => setPrefs((p) => ({ ...p, bgMode }))}
                  onToggleBlur={() =>
                    setPrefs((p) => ({ ...p, lyricsBlur: !p.lyricsBlur }))
                  }
                  onSelectLyricId={setSelectedLyricId}
                  onToggleOrig={() =>
                    setPrefs((p) => ({ ...p, showOrig: !p.showOrig }))
                  }
                  onToggleTrans={() =>
                    setPrefs((p) => ({ ...p, showTrans: !p.showTrans }))
                  }
                  onToggleRoma={() =>
                    setPrefs((p) => ({ ...p, showRoma: !p.showRoma }))
                  }
                  onAdjustOffset={(delta) =>
                    setOffsetMs((v) => (delta === 0 ? 0 : v + delta))
                  }
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Compact Mode Bottom-Right Floating Orb to Expand Track Info & Controls */}
      {compactMode && (
        <button
          type="button"
          onClick={() => {
            setCompactDeckOpen((v) => !v);
            setTrackMenuOpen(false);
            setSettingsMenuOpen(false);
          }}
          title={compactDeckOpen ? '收起播放信息' : '展开播放信息与控制'}
          className="fixed bottom-6 right-6 z-40 h-13 w-13 rounded-full overflow-hidden ring-1 ring-white/25 bg-black/45 backdrop-blur-xl shadow-[0_10px_30px_rgba(0,0,0,0.45)] flex items-center justify-center cursor-pointer m3-press transition-all hover:ring-white/45"
        >
          {compactDeckOpen ? (
            <X size={20} className="text-white" />
          ) : (
            <div className="relative w-full h-full">
              <CoverArt
                src={activeTrack.coverUrl}
                alt={activeTrack.title}
                borderless
                className="w-full h-full rounded-full"
                iconSize={20}
              />
              {isPlaying && (
                <div className="absolute inset-0 bg-black/28 flex items-center justify-center">
                  <span className="m3-eq" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                </div>
              )}
            </div>
          )}
        </button>
      )}
    </div>
  );
}

function CiderLyricsStage({
  align,
  prefs,
  activeTrack,
  activeBundle,
  activeLineIndex,
  adjustedMs,
  offsetMs,
  isPlaying,
  dossierLoading,
  userScrollingLyrics,
  lyricsContainerRef,
  lineRefs,
  onWheelOrTouch,
  onSnapBack,
  onSeekTo,
  emptyAction,
}: {
  align: 'left' | 'center';
  prefs: ImmersivePrefs;
  activeTrack: CanonicalTrack;
  activeBundle: LyricBundle | null;
  activeLineIndex: number;
  adjustedMs: number;
  offsetMs: number;
  isPlaying: boolean;
  dossierLoading: boolean;
  userScrollingLyrics: boolean;
  lyricsContainerRef: MutableRefObject<HTMLDivElement | null>;
  lineRefs: MutableRefObject<Array<HTMLButtonElement | null>>;
  onWheelOrTouch: () => void;
  onSnapBack: () => void;
  onSeekTo: (ms: number) => void;
  emptyAction?: ReactNode;
}) {
  if (!activeBundle) {
    if (dossierLoading) {
      return (
        <div className="h-full flex items-center justify-center">
          <Loader2 size={24} className="animate-spin text-white/55" />
        </div>
      );
    }
    return (
      <div
        className={`h-full flex flex-col justify-center ${
          align === 'center' ? 'items-center text-center' : 'items-start'
        }`}
      >
        <Music size={34} className="text-white/24 mb-3" />
        <div className="text-xl font-semibold text-white/55">暂无歌词</div>
        <div className="text-xs text-white/36 mt-1.5 truncate max-w-full">
          {activeTrack.title} · {activeTrack.artists.join(' / ')}
        </div>
        {emptyAction}
      </div>
    );
  }

  const isCentered = align === 'center';
  const showIntroInterlude =
    activeBundle.synced &&
    activeLineIndex < 0 &&
    (activeBundle.lines[0]?.timeMs ?? 0) > 2000;

  return (
    <div className="relative h-full w-full">
      <div
        ref={lyricsContainerRef}
        onWheel={onWheelOrTouch}
        onTouchStart={onWheelOrTouch}
        style={{
          paddingTop: '34vh',
          paddingBottom: '56vh',
        }}
        className="m3-cider-lyrics-mask h-full overflow-y-auto px-5 sm:px-7 space-y-5"
      >
        {showIntroInterlude && (
          <div
            className={`px-4 py-3 -mx-4 flex ${
              isCentered ? 'justify-center' : 'justify-start'
            }`}
          >
            <span
              className={`m3-cider-interlude-dots ${
                !isPlaying ? 'm3-cider-paused' : ''
              }`}
              aria-label="前奏"
            >
              <span />
              <span />
              <span />
            </span>
          </div>
        )}

        {activeBundle.lines.map((line, i) => {
          const isActive = i === activeLineIndex;
          const clickable = activeBundle.synced && line.timeMs !== undefined;
          const nextTimeMs = activeBundle.lines[i + 1]?.timeMs;
          const showMidInterlude =
            activeBundle.synced &&
            isActive &&
            line.timeMs !== undefined &&
            nextTimeMs !== undefined &&
            nextTimeMs - line.timeMs >= 8000 &&
            adjustedMs > line.timeMs + 4500 &&
            adjustedMs < nextTimeMs - 700;

          let lineOpacity = 0.86;
          let lineBlurPx = 0;

          if (activeBundle.synced && activeLineIndex >= 0) {
            if (userScrollingLyrics) {
              lineOpacity = isActive ? 1 : 0.68;
              lineBlurPx = 0;
            } else if (isActive) {
              lineOpacity = 1;
              lineBlurPx = 0;
            } else {
              const dist = Math.abs(i - activeLineIndex);
              if (i < activeLineIndex) {
                lineOpacity = dist === 1 ? 0.28 : dist === 2 ? 0.18 : 0.12;
                lineBlurPx = dist === 1 ? 0.9 : dist === 2 ? 1.8 : 2.6;
              } else {
                lineOpacity =
                  dist === 1
                    ? 0.48
                    : dist === 2
                      ? 0.34
                      : dist === 3
                        ? 0.24
                        : 0.16;
                lineBlurPx =
                  dist === 1
                    ? 0.7
                    : dist === 2
                      ? 1.6
                      : dist === 3
                        ? 2.4
                        : 3.2;
              }
            }
          }

          if (!prefs.lyricsBlur) {
            lineBlurPx = 0;
          }

          return (
            <div key={`${i}_${line.timeMs ?? 'p'}`}>
              <button
                ref={(el) => {
                  lineRefs.current[i] = el;
                }}
                type="button"
                onClick={() => {
                  if (clickable && line.timeMs !== undefined) {
                    onSeekTo(Math.max(0, line.timeMs - offsetMs));
                  }
                }}
                style={{
                  opacity: lineOpacity,
                  filter: lineBlurPx > 0 ? `blur(${lineBlurPx}px)` : 'none',
                  transform: isActive ? 'scale(1.02)' : 'scale(1)',
                }}
                className={`m3-cider-lyric-line w-full px-4 py-3 -mx-4 rounded-2xl ${
                  isCentered
                    ? 'text-center origin-center'
                    : 'text-left origin-left'
                } ${clickable ? 'cursor-pointer' : 'cursor-default'} ${
                  isActive ? 'm3-cider-lyric-active text-white' : 'text-white'
                } hover:!opacity-95 hover:!blur-none hover:bg-white/[0.06]`}
              >
                {prefs.showRoma && line.romaji && (
                  <div className="text-[12.5px] sm:text-[13.5px] font-medium tracking-wide text-white/58 mb-1">
                    {line.romaji}
                  </div>
                )}

                {prefs.showOrig && (
                  <div
                    className={
                      isCentered
                        ? 'text-[28px] sm:text-[36px] xl:text-[42px] font-bold leading-[1.22] tracking-[-0.022em]'
                        : 'text-[25px] sm:text-[31px] xl:text-[36px] font-bold leading-[1.24] tracking-[-0.02em]'
                    }
                  >
                    {line.text}
                  </div>
                )}

                {prefs.showTrans && line.translation && (
                  <div className="text-[15.5px] sm:text-[18px] font-semibold leading-snug text-white/78 mt-2">
                    {line.translation}
                  </div>
                )}
              </button>

              {showMidInterlude && (
                <div
                  className={`px-4 pt-3 pb-1 -mx-4 flex ${
                    isCentered ? 'justify-center' : 'justify-start'
                  }`}
                >
                  <span
                    className={`m3-cider-interlude-dots ${
                      !isPlaying ? 'm3-cider-paused' : ''
                    }`}
                    aria-label="间奏"
                  >
                    <span />
                    <span />
                    <span />
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {userScrollingLyrics && activeBundle.synced && activeLineIndex >= 0 && (
        <div
          className={`pointer-events-none absolute inset-x-0 flex ${
            isCentered ? 'bottom-28 justify-center' : 'bottom-8 justify-center'
          }`}
        >
          <button
            type="button"
            onClick={onSnapBack}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/24 backdrop-blur-md border border-white/15 text-xs font-medium text-white shadow-lg cursor-pointer transition-colors"
          >
            <RotateCcw size={12} />
            <span>回到当前歌词</span>
          </button>
        </div>
      )}
    </div>
  );
}

function CiderSettingsPopover({
  alignRight = false,
  prefs,
  rightPane,
  lyricsList,
  activeBundle,
  offsetMs,
  onSelectLayout,
  onSelectBg,
  onToggleBlur,
  onSelectLyricId,
  onToggleOrig,
  onToggleTrans,
  onToggleRoma,
  onAdjustOffset,
}: {
  alignRight?: boolean;
  prefs: ImmersivePrefs;
  rightPane: RightPane;
  lyricsList: LyricBundle[];
  activeBundle: LyricBundle | null;
  offsetMs: number;
  onSelectLayout: (mode: 'split' | 'centered' | 'artwork-only') => void;
  onSelectBg: (bg: CiderBgMode) => void;
  onToggleBlur: () => void;
  onSelectLyricId: (id: string) => void;
  onToggleOrig: () => void;
  onToggleTrans: () => void;
  onToggleRoma: () => void;
  onAdjustOffset: (delta: number) => void;
}) {
  const activeLayoutMode: 'split' | 'centered' | 'artwork-only' =
    prefs.layoutStyle === 'centered'
      ? 'centered'
      : rightPane === 'none'
        ? 'artwork-only'
        : 'split';

  return (
    <div
      data-cider-popover
      className={`m3-cider-popover absolute bottom-12 z-30 w-[280px] rounded-2xl p-3.5 space-y-3.5 text-xs text-white/90 ${
        alignRight ? 'right-0' : 'left-1/2 -translate-x-1/2'
      }`}
    >
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-white/48">视图布局</div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/8">
          {(
            [
              { id: 'split', label: '分栏' },
              { id: 'centered', label: '居中歌词' },
              { id: 'artwork-only', label: '极简封面' },
            ] as const
          ).map((item) => {
            const active = activeLayoutMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectLayout(item.id)}
                className={`py-1.5 rounded-lg text-[11.5px] font-medium cursor-pointer transition-all ${
                  active
                    ? 'bg-white/22 text-white shadow-sm'
                    : 'text-white/58 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-white/48">动态背景</div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/8">
          {(
            [
              { id: 'mesh', label: '流体极光' },
              { id: 'artwork', label: '动态封面' },
              { id: 'solid', label: '极简纯色' },
            ] as const
          ).map((item) => {
            const active = prefs.bgMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectBg(item.id)}
                className={`py-1.5 rounded-lg text-[11.5px] font-medium cursor-pointer transition-all ${
                  active
                    ? 'bg-white/22 text-white shadow-sm'
                    : 'text-white/58 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between pt-0.5">
        <span className="text-[12px] text-white/82">歌词景深模糊</span>
        <button
          type="button"
          role="switch"
          aria-checked={prefs.lyricsBlur}
          onClick={onToggleBlur}
          className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
            prefs.lyricsBlur ? 'bg-white/36' : 'bg-white/14'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform mt-0.5 ${
              prefs.lyricsBlur ? 'translate-x-[18px]' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      {lyricsList.length > 0 && activeBundle && (
        <div className="pt-2.5 border-t border-white/10 space-y-2.5">
          {lyricsList.length > 1 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-white/48 shrink-0">歌词源</span>
              <select
                value={activeBundle.id}
                onChange={(e) => onSelectLyricId(e.target.value)}
                className="h-7 max-w-[170px] px-2 rounded-lg bg-white/10 border border-white/12 text-[11.5px] text-white focus:outline-none truncate cursor-pointer"
              >
                {lyricsList.map((b) => (
                  <option
                    key={b.id}
                    value={b.id}
                    className="bg-zinc-900 text-white"
                  >
                    {b.providerLabel}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-white/48">显示内容</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleOrig}
                className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  prefs.showOrig
                    ? 'bg-white/20 text-white'
                    : 'bg-white/6 text-white/45 hover:text-white'
                }`}
              >
                原文
              </button>
              {activeBundle.hasTranslation && (
                <button
                  type="button"
                  onClick={onToggleTrans}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                    prefs.showTrans
                      ? 'bg-white/20 text-white'
                      : 'bg-white/6 text-white/45 hover:text-white'
                  }`}
                >
                  翻译
                </button>
              )}
              {activeBundle.hasRomaji && (
                <button
                  type="button"
                  onClick={onToggleRoma}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                    prefs.showRoma
                      ? 'bg-white/20 text-white'
                      : 'bg-white/6 text-white/45 hover:text-white'
                  }`}
                >
                  罗马音
                </button>
              )}
            </div>
          </div>

          {activeBundle.synced && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-white/48">时间微调</span>
              <div className="flex items-center gap-1 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => onAdjustOffset(-500)}
                  className="px-2 py-0.5 rounded-md bg-white/8 hover:bg-white/16 text-white/75 hover:text-white cursor-pointer transition-colors"
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  onClick={() => onAdjustOffset(0)}
                  title="点击归零"
                  className="min-w-[42px] py-0.5 text-center text-white/85 hover:text-white cursor-pointer"
                >
                  {offsetMs === 0
                    ? '0s'
                    : `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}s`}
                </button>
                <button
                  type="button"
                  onClick={() => onAdjustOffset(500)}
                  className="px-2 py-0.5 rounded-md bg-white/8 hover:bg-white/16 text-white/75 hover:text-white cursor-pointer transition-colors"
                >
                  +0.5s
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CiderTrackOverflowMenu({
  activeTrack,
  activeVariant,
  onClose,
  onAskAi,
  onOpenInfo,
  onSwitchSource,
}: {
  activeTrack: CanonicalTrack;
  activeVariant: SourceVariant | null;
  onClose: () => void;
  onAskAi: () => void;
  onOpenInfo: () => void;
  onSwitchSource: (provider: ProviderId) => void;
}) {
  return (
    <div
      data-cider-popover
      className="m3-cider-popover absolute right-0 bottom-11 z-30 w-[240px] rounded-2xl p-1.5 text-xs text-white/90"
    >
      <button
        type="button"
        onClick={onAskAi}
        className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 hover:bg-white/12 cursor-pointer transition-colors text-left"
      >
        <Sparkles size={14} className="text-white/75 shrink-0" />
        <span>问问 AI 关于这首歌</span>
      </button>

      <button
        type="button"
        onClick={onOpenInfo}
        className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 hover:bg-white/12 cursor-pointer transition-colors text-left"
      >
        <Info size={14} className="text-white/75 shrink-0" />
        <span>查看歌曲详情与制作</span>
      </button>

      {activeTrack.sources.length > 0 && (
        <div className="mt-1.5 pt-1.5 border-t border-white/10">
          <div className="px-2.5 py-1 text-[10.5px] font-medium text-white/45">
            切换音源
          </div>
          {activeTrack.sources.map((variant) => {
            const meta = PROVIDER_UI_META[variant.provider];
            const isCur =
              activeVariant?.provider === variant.provider &&
              activeVariant?.providerTrackId === variant.providerTrackId;
            return (
              <button
                key={`${variant.provider}_${variant.providerTrackId}`}
                type="button"
                onClick={() => onSwitchSource(variant.provider)}
                className="w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 hover:bg-white/12 cursor-pointer transition-colors text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: meta?.color ?? '#a3a3a3' }}
                  />
                  <span className="truncate">
                    {meta?.name ?? variant.provider}
                  </span>
                  {variant.qualityLabel && (
                    <span className="text-[10px] text-white/42 shrink-0">
                      {variant.qualityLabel}
                    </span>
                  )}
                </span>
                {isCur && <Check size={13} className="text-white shrink-0" />}
              </button>
            );
          })}
        </div>
      )}

      {activeVariant?.externalUrl && (
        <div className="mt-1.5 pt-1.5 border-t border-white/10">
          <a
            href={activeVariant.externalUrl}
            target="_blank"
            rel="noreferrer"
            onClick={onClose}
            className="w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 hover:bg-white/12 transition-colors text-white/82"
          >
            <span>在原平台打开</span>
            <ExternalLink size={13} className="text-white/50 shrink-0" />
          </a>
        </div>
      )}
    </div>
  );
}

function CiderTrackInfoStage({
  activeTrack,
  activeVariant,
  matchingDossier,
  switchSource,
}: {
  activeTrack: CanonicalTrack;
  activeVariant: SourceVariant | null;
  matchingDossier: TrackDossier | null;
  switchSource: (provider: ProviderId) => void;
}) {
  const infoItems = [
    { label: '发行', value: matchingDossier?.releaseDate },
    { label: '厂牌', value: matchingDossier?.recordLabel },
    { label: '语种', value: matchingDossier?.language },
    { label: '时长', value: formatDuration(activeTrack.durationMs) },
    {
      label: 'BPM',
      value: matchingDossier?.bpm ? String(matchingDossier.bpm) : undefined,
    },
    { label: 'ISRC', value: matchingDossier?.isrc || activeTrack.isrc },
  ].filter((item) => Boolean(item.value));

  return (
    <div className="space-y-7 text-white/85 w-full">
      <div className="space-y-3">
        <h2 className="text-[22px] font-bold tracking-tight text-white">
          歌曲信息
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
          {infoItems.map((item) => (
            <div key={item.label}>
              <div className="text-[11px] font-medium text-white/45">
                {item.label}
              </div>
              <div className="text-[13.5px] font-medium text-white/92 truncate mt-0.5 tabular-nums">
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {matchingDossier && matchingDossier.credits.length > 0 && (
        <div className="pt-5 border-t border-white/10 space-y-2.5">
          <div className="text-xs font-semibold text-white/55">制作人员</div>
          <div className="space-y-2 text-[13px]">
            {matchingDossier.credits.slice(0, 6).map((c, idx) => (
              <div
                key={`${c.role}_${c.name}_${idx}`}
                className="flex items-center justify-between gap-4"
              >
                <span className="text-white/50 capitalize">{c.role}</span>
                <span className="text-white/90 font-medium text-right truncate">
                  {c.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="pt-5 border-t border-white/10 space-y-2">
        <div className="text-xs font-semibold text-white/55">可用音源</div>
        <div className="space-y-1">
          {activeTrack.sources.map((variant) => {
            const meta = PROVIDER_UI_META[variant.provider];
            const isCur =
              activeVariant?.provider === variant.provider &&
              activeVariant?.providerTrackId === variant.providerTrackId;
            return (
              <div
                key={`${variant.provider}_${variant.providerTrackId}`}
                className={`px-3 py-2 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                  isCur ? 'bg-white/12' : 'hover:bg-white/7'
                }`}
              >
                <button
                  type="button"
                  onClick={() => switchSource(variant.provider)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: meta?.color ?? '#a3a3a3' }}
                  />
                  <span className="text-[13px] font-medium text-white truncate">
                    {meta?.name ?? variant.provider}
                  </span>
                  {variant.qualityLabel && (
                    <span className="text-[11px] text-white/45 shrink-0">
                      {variant.qualityLabel}
                    </span>
                  )}
                </button>

                <div className="flex items-center gap-2.5 shrink-0">
                  {isCur && <Check size={14} className="text-white" />}
                  {variant.externalUrl && (
                    <a
                      href={variant.externalUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="在原平台打开"
                      className="text-white/45 hover:text-white transition-colors"
                    >
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {matchingDossier && matchingDossier.comments.length > 0 && (
        <div className="pt-5 border-t border-white/10 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white/55">
            <MessageSquare size={13} />
            <span>热评</span>
          </div>
          <div className="space-y-3.5">
            {matchingDossier.comments.slice(0, 6).map((c) => (
              <div
                key={c.id}
                className="pb-3 last:pb-0 border-b last:border-b-0 border-white/8 space-y-1.5"
              >
                <div className="text-[13px] text-white/88 leading-relaxed">
                  {c.content}
                </div>
                <div className="flex items-center justify-between text-[11px] text-white/45">
                  <span>{c.author}</span>
                  {c.likedCount > 0 && (
                    <span className="tabular-nums">♥ {c.likedCount}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
