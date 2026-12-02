import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  GripVertical,
  ListOrdered,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CanonicalTrack, PlayMode } from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { PROVIDER_UI_META, formatDuration } from '../lib/api';
import { useCoverPalette } from '../lib/palette';
import { CoverArt } from './CoverArt';
import { ProviderBadge } from './ProviderBadge';

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, a, input, [data-no-scrub]'))
  );
}

const PLAY_MODE_META: Record<
  PlayMode,
  { label: string; icon: typeof ArrowRight }
> = {
  order: { label: '顺序播放', icon: ArrowRight },
  'repeat-all': { label: '列表循环', icon: Repeat },
  'repeat-one': { label: '单曲循环', icon: Repeat1 },
  shuffle: { label: '随机播放', icon: Shuffle },
};

export function PlayerDock({
  onInspectTrack,
  onOpenLoginSettings,
  onOpenNowPlaying,
}: {
  onInspectTrack: (track: CanonicalTrack) => void;
  onOpenLoginSettings?: () => void;
  onOpenNowPlaying?: () => void;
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
    queueIndex,
    showVideoDrawer,
    playbackNotice,
    playbackNoticeNeedsLogin,
    noticeProvider,
    setShowVideoDrawer,
    clearNotice,
    playTrack,
    switchSource,
    togglePlay,
    seekTo,
    setVolume,
    toggleMute,
    cyclePlayMode,
    nextTrack,
    prevTrack,
    removeQueueItem,
    moveQueueItem,
    clearQueue,
  } = usePlayer();

  const [showSources, setShowSources] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [hoverProgress, setHoverProgress] = useState<{
    ratio: number;
    ms: number;
  } | null>(null);
  const trayRef = useRef<HTMLDivElement | null>(null);
  const coverPalette = useCoverPalette(activeTrack?.coverUrl);

  useEffect(() => {
    if (!showSources && !showQueue) return;
    const close = () => {
      setShowSources(false);
      setShowQueue(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [showSources, showQueue]);

  if (!activeTrack && !playbackNotice) {
    return null;
  }

  const canScrub = Boolean(activeTrack && durationMs > 0);
  const livePct =
    durationMs > 0
      ? Math.min(100, Math.max(0, (currentTimeMs / durationMs) * 100))
      : 0;
  const displayPct =
    scrubbing && scrubRatio !== null ? scrubRatio * 100 : livePct;
  const displayTimeMs =
    scrubbing && scrubRatio !== null
      ? Math.round(scrubRatio * durationMs)
      : currentTimeMs;

  const computeTrayRatio = (clientX: number): number => {
    const rect = trayRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handleTrayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !canScrub || isInteractiveTarget(e.target)) return;
    e.preventDefault();
    const ratio = computeTrayRatio(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubbing(true);
    setScrubRatio(ratio);
    setHoverProgress({ ratio, ms: Math.round(ratio * durationMs) });
  };

  const handleTrayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canScrub) return;
    const ratio = computeTrayRatio(e.clientX);
    if (scrubbing) {
      setScrubRatio(ratio);
      setHoverProgress({ ratio, ms: Math.round(ratio * durationMs) });
      return;
    }
    if (isInteractiveTarget(e.target)) {
      if (hoverProgress !== null) setHoverProgress(null);
      return;
    }
    setHoverProgress({ ratio, ms: Math.round(ratio * durationMs) });
  };

  const finishTrayScrub = (
    e: React.PointerEvent<HTMLDivElement>,
    commit: boolean,
  ) => {
    if (!scrubbing) return;
    const ratio = computeTrayRatio(e.clientX);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setScrubbing(false);
    setScrubRatio(null);
    if (commit && canScrub) {
      seekTo(Math.round(ratio * durationMs));
    }
  };

  const activeMeta = activeVariant
    ? PROVIDER_UI_META[activeVariant.provider]
    : null;

  const dockAccentStyle = coverPalette
    ? ({
        '--dock-accent': `${coverPalette.primary.r}, ${coverPalette.primary.g}, ${coverPalette.primary.b}`,
      } as React.CSSProperties)
    : undefined;

  return (
    <div
      style={dockAccentStyle}
      className="relative z-30 shrink-0 select-none"
    >
      {/* Floating Timestamp Preview Pill (above the sky-blended progress area) */}
      {hoverProgress && canScrub && (
        <div
          style={{
            left: `${Math.min(95, Math.max(5, hoverProgress.ratio * 100))}%`,
          }}
          className="pointer-events-none absolute -top-6 z-40 -translate-x-1/2 px-2.5 py-0.5 rounded-full m3-hark-cta font-mono text-[10.5px] tabular-nums shadow-sm whitespace-nowrap"
        >
          {formatDuration(hoverProgress.ms)}
        </div>
      )}

      {/* Source Switcher Popover (Borderless compact rounded-xl matching Queue) */}
      {showSources && activeTrack && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute bottom-[68px] left-5 z-40 w-64 rounded-xl m3-popover p-1.5 space-y-0.5"
        >
          <div className="px-2.5 py-1.5 text-[10.5px] font-medium text-[var(--muted-foreground)]">
            切换播放音源
          </div>
          {activeTrack.sources.map((s) => {
            const isCur =
              activeVariant?.provider === s.provider &&
              activeVariant?.providerTrackId === s.providerTrackId;
            return (
              <div
                key={`${s.provider}_${s.providerTrackId}`}
                className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors m3-press ${
                  isCur
                    ? 'bg-[var(--sidebar-row-selected)]'
                    : 'hover:bg-[var(--sidebar-row-hover)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    switchSource(s.provider);
                    setShowSources(false);
                  }}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <ProviderBadge provider={s.provider} compact />
                  <span className="text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                    {s.qualityLabel ||
                      (s.playbackKind === 'preview'
                        ? '30s'
                        : s.playbackKind === 'external'
                          ? 'Web'
                          : 'Full')}
                  </span>
                </button>
                {s.externalUrl && (
                  <a
                    href={s.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                  >
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Queue Popover */}
      {showQueue && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute bottom-[68px] right-5 z-40 w-80 max-h-80 rounded-xl m3-popover flex flex-col overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-[var(--foreground)]/[0.06] flex items-center justify-between text-xs font-medium">
            <span>队列 ({queue.length})</span>
            <div className="flex items-center gap-2">
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={clearQueue}
                  className="text-[11px] font-normal text-[var(--muted-foreground)] hover:text-rose-400 cursor-pointer transition-colors"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowQueue(false)}
                className="p-0.5 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto m3-no-scrollbar p-1.5 space-y-0.5">
            {queue.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-[var(--muted-foreground)]">
                队列为空
              </div>
            ) : (
              queue.map((t, idx) => (
                <div
                  key={`${t.canonicalId}_${idx}`}
                  draggable
                  onDragStart={(e) => {
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== idx) setDragOverIndex(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null && dragIndex !== idx) {
                      moveQueueItem(dragIndex, idx);
                    }
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onClick={() => playTrack(t)}
                  className={`group w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded-md text-left text-xs cursor-pointer transition-colors ${
                    idx === queueIndex
                      ? 'bg-[var(--foreground)]/[0.06] font-medium'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar-row-hover)]'
                  } ${
                    dragOverIndex === idx && dragIndex !== idx
                      ? 'ring-1 ring-[var(--primary)]/60'
                      : ''
                  }`}
                >
                  <span className="w-4 flex items-center justify-center shrink-0 opacity-65 group-hover:opacity-85 cursor-grab">
                    <GripVertical size={11} className="hidden group-hover:block" />
                    {idx === queueIndex && isPlaying ? (
                      <span
                        className="m3-eq m3-eq-accent group-hover:hidden scale-75"
                        aria-hidden="true"
                      >
                        <span />
                        <span />
                        <span />
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] opacity-65 group-hover:hidden">
                        {idx + 1}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate ${
                        idx === queueIndex
                          ? 'text-[var(--primary)]'
                          : 'text-[var(--foreground)]'
                      }`}
                    >
                      {t.title}
                    </div>
                    <div className="truncate text-[10px] text-[var(--muted-foreground)]">
                      {t.artists.join(' / ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeQueueItem(idx);
                    }}
                    title="移除"
                    className="p-1 rounded opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-rose-400 cursor-pointer transition-opacity shrink-0"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Borderless Sky-Blended Progress Area (Melts Directly into Sky Canvas) */}
      <div className="overflow-hidden m3-player-dock">
        {playbackNotice && (
          <div
            data-no-scrub="true"
            className="px-6 py-1.5 flex items-center justify-between gap-2 text-[11px] text-amber-400"
          >
            <div className="flex items-center gap-2.5 truncate">
              <span className="truncate">{playbackNotice}</span>
              {playbackNoticeNeedsLogin && onOpenLoginSettings && (
                <button
                  type="button"
                  onClick={onOpenLoginSettings}
                  className="px-2.5 py-0.5 rounded-full m3-hark-cta text-[10px] font-medium shrink-0 cursor-pointer"
                >
                  {noticeProvider === 'ytmusic' ? '设置 Cookie' : '去登录'}
                </button>
              )}
              {activeVariant?.externalUrl && (
                <a
                  href={activeVariant.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline shrink-0"
                >
                  <span>打开</span>
                  <ExternalLink size={10} />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={clearNotice}
              className="p-0.5 rounded-full hover:text-[var(--foreground)] cursor-pointer"
            >
              <X size={12} />
            </button>
          </div>
        )}

        <div
          ref={trayRef}
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.round(durationMs / 1000)}
          aria-valuenow={Math.round(displayTimeMs / 1000)}
          onPointerDown={handleTrayPointerDown}
          onPointerMove={handleTrayPointerMove}
          onPointerUp={(e) => finishTrayScrub(e, true)}
          onPointerCancel={(e) => finishTrayScrub(e, false)}
          onPointerLeave={() => {
            if (!scrubbing) setHoverProgress(null);
          }}
          className={`relative h-[64px] px-6 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 ${
            canScrub ? (scrubbing ? 'cursor-grabbing' : 'cursor-pointer') : ''
          }`}
        >
          {/* Hover Ghost Wash & Whisper Hairline */}
          {hoverProgress && !scrubbing && canScrub && (
            <>
              <div
                aria-hidden="true"
                style={{ width: `${hoverProgress.ratio * 100}%` }}
                className="pointer-events-none absolute inset-y-0 left-0 z-0 m3-dock-progress-ghost"
              />
              <div
                aria-hidden="true"
                style={{ left: `${hoverProgress.ratio * 100}%` }}
                className="pointer-events-none absolute bottom-0 top-2 z-0 w-px bg-[var(--foreground)]/22"
              />
            </>
          )}

          {/* Feathered Ambient Progress Wash + Bottom Glow Line */}
          <div
            aria-hidden="true"
            style={{ width: `${displayPct}%` }}
            className={`pointer-events-none absolute inset-y-0 left-0 z-0 m3-dock-progress-fill ${
              scrubbing ? '' : 'transition-[width] duration-150 ease-out'
            }`}
          >
            {displayPct > 0.3 && (
              <>
                <div className="absolute inset-y-0 right-0 w-px m3-dock-progress-edge" />
                <div className="absolute inset-x-0 bottom-0 h-[2px] m3-dock-progress-floor" />
              </>
            )}
          </div>

          {/* Left: Cover + Stacked Title & Artist/Source */}
          <div className="relative z-10 flex items-center gap-3 min-w-0">
          {activeTrack && (
            <>
              <button
                type="button"
                onClick={() => onInspectTrack(activeTrack)}
                title="查看歌词与歌曲详情"
                className="shrink-0 cursor-pointer m3-press rounded-xl ring-1 ring-transparent hover:ring-[var(--foreground)]/20 transition-all"
              >
                <CoverArt
                  src={activeTrack.coverUrl}
                  alt={activeTrack.title}
                  className="w-10 h-10 rounded-xl"
                  iconSize={15}
                />
              </button>
              <div className="min-w-0 flex-1">
                <div className="block max-w-full text-[13px] font-medium text-[var(--foreground)] truncate leading-snug">
                  {activeTrack.title}
                </div>
                <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                  <span className="text-[11.5px] text-[var(--muted-foreground)] truncate leading-snug">
                    {activeTrack.artists.join(' / ')}
                  </span>
                  {activeVariant && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => setShowSources((v) => !v)}
                      title={`音源: ${activeMeta?.name ?? activeVariant.provider}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full hover:bg-[var(--accent)] text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer shrink-0 transition-colors"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: activeMeta?.color ?? '#a3a3a3',
                        }}
                      />
                      <span>{activeMeta?.short ?? activeVariant.provider}</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

          {/* Center: Transport + Play Mode + Quiet Mono Time */}
          <div className="relative z-10 flex items-center justify-center gap-2 shrink-0">
          {(() => {
            const ModeIcon = PLAY_MODE_META[playMode].icon;
            return (
              <button
                type="button"
                onClick={cyclePlayMode}
                title={`播放模式: ${PLAY_MODE_META[playMode].label}`}
                className={`h-8 w-8 rounded-full flex items-center justify-center cursor-pointer m3-press ${
                  playMode === 'order'
                    ? 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                    : 'text-[var(--primary)] bg-[var(--accent)]'
                }`}
              >
                <ModeIcon size={13} />
              </button>
            );
          })()}

          <button
            type="button"
            onClick={prevTrack}
            disabled={queue.length === 0}
            className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 cursor-pointer m3-press"
          >
            <SkipBack size={14} />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={!activeTrack}
            className="w-9 h-9 rounded-full m3-hark-cta disabled:opacity-35 flex items-center justify-center cursor-pointer"
          >
            {isPlaying ? (
              <Pause size={13.5} fill="currentColor" />
            ) : (
              <Play size={13.5} fill="currentColor" className="ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={nextTrack}
            disabled={queue.length === 0}
            className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 cursor-pointer m3-press"
          >
            <SkipForward size={14} />
          </button>

            <span className="ml-2 text-[11px] font-mono text-[var(--muted-foreground)] tabular-nums pointer-events-none">
              {formatDuration(displayTimeMs)} / {formatDuration(durationMs)}
            </span>
          </div>

          {/* Right: Quiet Mute Button (Volume Bar Hidden), Video, Queue, Now Playing */}
          <div className="relative z-10 flex items-center justify-end gap-1.5 min-w-0">
            <button
              type="button"
              data-no-scrub="true"
              onClick={toggleMute}
              onWheel={(e) => {
                e.preventDefault();
                const step = e.deltaY < 0 ? 0.06 : -0.06;
                const next = Math.max(0, Math.min(1, (muted ? 0 : volume) + step));
                setVolume(next);
              }}
              title={
                muted
                  ? '取消静音 (M · 滚轮调音量)'
                  : `音量 ${Math.round(volume * 100)}% (点击静音 · 滚轮调节)`
              }
              className="hidden sm:flex h-8 w-8 rounded-full items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer shrink-0 m3-press"
            >
              {muted || volume === 0 ? (
                <VolumeX size={14} />
              ) : (
                <Volume2 size={14} />
              )}
            </button>

          {activeVariant?.provider === 'ytmusic' && (
            <button
              type="button"
              onClick={() => setShowVideoDrawer((v) => !v)}
              title="画面"
              className={`h-8 w-8 rounded-full flex items-center justify-center cursor-pointer m3-press ${
                showVideoDrawer
                  ? 'bg-[var(--accent)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
              }`}
            >
              <Video size={14} />
            </button>
          )}

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setShowQueue((v) => !v)}
            title="队列"
            className={`h-8 px-2.5 rounded-full flex items-center gap-1.5 text-xs cursor-pointer m3-press ${
              showQueue
                ? 'bg-[var(--accent)] text-[var(--foreground)]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
            }`}
          >
            <ListOrdered size={14} />
            <span className="text-[11px] font-mono tabular-nums text-[var(--muted-foreground)]">
              {queue.length}
            </span>
          </button>

          {activeTrack && onOpenNowPlaying && (
            <button
              type="button"
              onClick={onOpenNowPlaying}
              title="Now Playing (L)"
              className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer m3-press"
            >
              <Maximize2 size={13} />
            </button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
