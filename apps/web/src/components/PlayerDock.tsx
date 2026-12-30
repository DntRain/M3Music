import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  GripVertical,
  ListOrdered,
  Maximize2,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { trackGloss } from '../lib/gloss';
import type { CanonicalTrack, PlayMode } from '@m3/shared';
import { usePlayer, usePlayerTime } from '../contexts/PlayerContext';
import { PROVIDER_UI_META, formatDuration, playbackBadgeLabel } from '../lib/api';
import { useCoverPalette } from '../lib/palette';
import { ExpandableTrackRow } from './ExpandableTrackRow';
import { CoverArt } from './CoverArt';
import { ProviderBadge } from './ProviderBadge';
import { ProviderIcon } from './ProviderIcon';

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, a, input, textarea, [data-no-scrub]'))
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

const dockActionClass =
  'm3-hark-orb-btn size-9 @max-[480px]:size-7 @min-[620px]:size-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer';

function DockProgressWash({
  scrubbing,
  scrubRatio,
  durationMsRef,
}: {
  scrubbing: boolean;
  scrubRatio: number | null;
  durationMsRef: React.MutableRefObject<number>;
}) {
  const { currentTimeMs, durationMs } = usePlayerTime();
  const { seekTo } = usePlayer();
  durationMsRef.current = durationMs;

  const liveRatio =
    durationMs > 0 ? Math.min(1, Math.max(0, currentTimeMs / durationMs)) : 0;
  const displayRatio =
    scrubbing && scrubRatio !== null ? scrubRatio : liveRatio;

  return (
    <>
      {/* Scale the bottom line and its wash together across the full dock. */}
      <div
        aria-hidden="true"
        className={`m3-dock-progress-track pointer-events-none absolute inset-x-0 bottom-0 ${scrubbing ? 'h-[3px]' : 'h-px'}`}
      >
        <div
          style={{ transform: `scaleX(${displayRatio})` }}
          className={`m3-dock-progress-floor relative h-full origin-left ${
            scrubbing ? '' : 'transition-transform duration-150 ease-out'
          }`}
        />
      </div>
      {scrubbing && (
        <div
          aria-hidden="true"
          style={{ left: `clamp(5px, ${displayRatio * 100}%, calc(100% - 5px))` }}
          className="m3-dock-progress-thumb pointer-events-none absolute bottom-0 size-[10px] -translate-x-1/2 rounded-full"
        />
      )}
      {/* Pointer seeking uses the whole dock. Keep a native slider for keyboard input. */}
      <input
        type="range"
        aria-label={tr('播放进度')}
        min={0}
        max={durationMs}
        step={1000}
        value={Math.round(displayRatio * durationMs)}
        aria-valuetext={formatDuration(Math.round(displayRatio * durationMs))}
        disabled={!durationMs}
        onChange={(e) => seekTo(e.currentTarget.valueAsNumber)}
        className="pointer-events-none absolute inset-x-0 bottom-1 w-full h-2 opacity-0 focus-visible:opacity-100"
      />
    </>
  );
}

export function PlayerDock({
  onInspectTrack,
  showSettings,
  onOpenSettings,
  onOpenRadio,
  onOpenNowPlaying,
}: {
  onInspectTrack: (track: CanonicalTrack) => void;
  showSettings: boolean;
  onOpenSettings: () => void;
  onOpenRadio: () => void;
  onOpenNowPlaying?: () => void;
}) {
  const {
    activeTrack,
    activeVariant,
    isPlaying,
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

  const [popover, setPopover] = useState<'sources' | 'queue' | 'volume' | null>(null);
  const togglePopover = (panel: NonNullable<typeof popover>) =>
    setPopover((current) => (current === panel ? null : panel));
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const trayRef = useRef<HTMLDivElement | null>(null);
  const durationMsRef = useRef<number>(activeTrack?.durationMs ?? 0);
  const coverUrl = activeTrack?.coverUrl || activeVariant?.coverUrl;
  const coverPalette = useCoverPalette(coverUrl);

  useEffect(() => {
    if (!popover) return;
    const close = () => setPopover(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popover]);

  const volumePercent = muted ? 0 : Math.round(volume * 100);
  const getEffectiveDuration = () =>
    durationMsRef.current > 0
      ? durationMsRef.current
      : activeTrack?.durationMs ?? 0;
  const canScrub = Boolean(activeTrack);
  const queueLabel = tr('队列 ({0})', queue.length);

  const computeTrayRatio = (clientX: number): number => {
    const rect = trayRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handleTrayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const dur = getEffectiveDuration();
    if (!canScrub || e.button !== 0 || dur <= 0 || isInteractiveTarget(e.target)) return;
    e.preventDefault();
    const ratio = computeTrayRatio(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubbing(true);
    setScrubRatio(ratio);
  };

  const handleTrayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing || !canScrub || getEffectiveDuration() <= 0) return;
    setScrubRatio(computeTrayRatio(e.clientX));
  };

  const finishTrayScrub = (
    e: React.PointerEvent<HTMLDivElement>,
    commit: boolean,
  ) => {
    if (!scrubbing) return;
    const dur = getEffectiveDuration();
    const ratio = computeTrayRatio(e.clientX);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setScrubbing(false);
    setScrubRatio(null);
    if (commit && dur > 0) {
      seekTo(Math.round(ratio * dur));
    }
  };

  const activeMeta = activeVariant
    ? PROVIDER_UI_META[activeVariant.provider]
    : null;

  const dockAccentStyle = coverPalette
    ? ({
        '--dock-accent': `rgb(${coverPalette.primary.r} ${coverPalette.primary.g} ${coverPalette.primary.b})`,
      } as React.CSSProperties)
    : undefined;

  return (
    <div
      style={dockAccentStyle}
      className="m3-dock-shell col-span-full relative z-30 shrink-0 select-none"
    >
      {/* Show the target time while dragging. */}
      {scrubbing && scrubRatio !== null && canScrub && (
        <div
          style={{
            left: `${Math.min(95, Math.max(5, scrubRatio * 100))}%`,
          }}
          className="pointer-events-none absolute -top-6 z-40 -translate-x-1/2 px-2.5 py-0.5 rounded-full m3-hark-cta font-mono text-[10.5px] tabular-nums shadow-sm whitespace-nowrap"
        >
          {formatDuration(Math.round(scrubRatio * getEffectiveDuration()))}
        </div>
      )}

      {/* Source Switcher Popover (Borderless compact rounded-xl matching Queue) */}
      {popover === 'sources' && activeTrack && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute bottom-[calc(100%+4px)] left-5 z-40 w-64 rounded-xl m3-popover p-1.5 space-y-0.5"
        >
          <div className="px-2.5 py-1.5 text-[10.5px] font-medium text-[var(--muted-foreground)]">
            {tr('切换播放音源')}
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
                    setPopover(null);
                  }}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <ProviderBadge provider={s.provider} compact />
                  <span className="text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                    {playbackBadgeLabel(isCur && activeVariant ? activeVariant : s)}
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
      {popover === 'queue' && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute bottom-[calc(100%+4px)] right-5 z-40 w-80 max-h-80 rounded-xl m3-popover flex flex-col overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-[var(--foreground)]/[0.06] flex items-center justify-between text-xs font-medium">
            <span>{queueLabel}</span>
            <div className="flex items-center gap-2">
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={clearQueue}
                  className="text-[11px] font-normal text-[var(--muted-foreground)] hover:text-rose-400 cursor-pointer transition-colors"
                >
                  {tr('清空')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPopover(null)}
                className="p-0.5 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto m3-no-scrollbar p-1.5 divide-y divide-[var(--border-strong)]">
            {queue.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-[var(--muted-foreground)]">
                {tr('队列为空')}
              </div>
            ) : (
              queue.map((t, idx) => (
                <ExpandableTrackRow
                  key={`${t.canonicalId}_${idx}`}
                  track={t}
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
                      className={`m3-track-text ${
                        idx === queueIndex
                          ? 'text-[var(--primary)]'
                          : 'text-[var(--foreground)]'
                      }`}
                    >
                      {t.title}
                    </div>
                    <div className="m3-track-text text-[10px] text-[var(--muted-foreground)]">
                      {t.artists.join(' / ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeQueueItem(idx);
                    }}
                    title={tr('移除')}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-rose-400 cursor-pointer transition-opacity shrink-0"
                  >
                    <X size={11} />
                  </button>
                </ExpandableTrackRow>
              ))
            )}
          </div>
        </div>
      )}

      <div className="@container m3-player-dock">
        {playbackNotice && (
          <div
            data-no-scrub="true"
            className="px-6 py-1.5 flex items-center justify-between gap-2 text-[11px] text-amber-400"
          >
            <div className="flex items-center gap-2.5 truncate">
              <span className="truncate">{playbackNotice}</span>
              {playbackNoticeNeedsLogin && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="px-2.5 py-0.5 rounded-full m3-hark-cta text-[10px] font-medium shrink-0 cursor-pointer"
                >
                  {noticeProvider === 'ytmusic' ? tr('设置 Cookie') : tr('去登录')}
                </button>
              )}
              {activeVariant?.externalUrl && (
                <a
                  href={activeVariant.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline shrink-0"
                >
                  <span>{tr('打开')}</span>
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
          onPointerDown={handleTrayPointerDown}
          onPointerMove={handleTrayPointerMove}
          onPointerUp={(e) => finishTrayScrub(e, true)}
          onPointerCancel={(e) => finishTrayScrub(e, false)}
          className={`m3-dock-layout relative grid items-center gap-2 p-[var(--workspace-edge)] ${
            canScrub ? (scrubbing ? 'cursor-grabbing' : 'cursor-pointer') : ''
          }`}
        >
          {activeTrack && (
            <DockProgressWash
              scrubbing={scrubbing}
              scrubRatio={scrubRatio}
              durationMsRef={durationMsRef}
            />
          )}

          <div className="relative z-10 flex items-center gap-2 min-w-0">
            {showSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                title={tr('设置')}
                aria-label={tr('设置')}
                className={dockActionClass}
              >
                <Settings size={16} strokeWidth={1.85} />
              </button>
            )}
            {activeTrack && (
              <div data-no-scrub className="m3-dock-track flex items-center min-w-10 cursor-auto">
                <button
                  type="button"
                  onClick={() => onInspectTrack(activeTrack)}
                  title={tr('查看歌词与歌曲详情')}
                  aria-label={`${tr('查看歌词与歌曲详情')} · ${activeTrack.title} · ${activeTrack.artists.join(' / ')}`}
                  className="shrink-0 cursor-pointer m3-press rounded-full ring-1 ring-transparent hover:ring-[var(--foreground)]/20 transition-all"
                >
                  <CoverArt
                    src={coverUrl}
                    alt={activeTrack.title}
                    className="size-10 rounded-full"
                    iconSize={15}
                  />
                </button>
                <div className="m3-dock-track-info min-w-0 max-w-xs overflow-hidden">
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
                        onClick={() => togglePopover('sources')}
                        aria-expanded={popover === 'sources'}
                        title={tr('音源: {0}', activeMeta?.name ?? activeVariant.provider)}
                        aria-label={tr('音源: {0}', activeMeta?.name ?? activeVariant.provider)}
                        className="inline-flex items-center justify-center w-5 h-5 rounded-full hover:bg-[var(--accent)] cursor-pointer shrink-0 transition-colors"
                      >
                        <ProviderIcon provider={activeVariant.provider} size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTrack && (
              <div data-no-scrub className="m3-hark-switcher h-11 rounded-full flex items-center gap-1 px-2 shrink-0 cursor-auto @max-[620px]:gap-0 @max-[620px]:px-1">
                {(() => {
                  const ModeIcon = PLAY_MODE_META[playMode].icon;
                  return (
                    <button
                      type="button"
                      onClick={cyclePlayMode}
                      title={tr('播放模式: {0}', tr(PLAY_MODE_META[playMode].label))}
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
                  aria-label={tr('上一首')}
                  disabled={queue.length === 0}
                  className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 cursor-pointer m3-press"
                >
                  <SkipBack size={14} />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? tr('暂停') : tr('播放')}
                  onPointerMove={trackGloss}
                  className="m3-gloss m3-gloss-cta w-9 h-9 rounded-full cursor-pointer"
                >
                  <span>
                    {isPlaying ? (
                      <Pause size={13.5} fill="currentColor" />
                    ) : (
                      <Play size={13.5} fill="currentColor" className="ml-0.5" />
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={nextTrack}
                  aria-label={tr('下一首')}
                  disabled={queue.length === 0}
                  className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 cursor-pointer m3-press"
                >
                  <SkipForward size={14} />
                </button>
              </div>
            )}
          </div>

          <div className="relative z-10 flex items-center justify-end gap-1 @min-[620px]:gap-2">
            <button
              type="button"
              onClick={onOpenRadio}
              title={tr('漫游')}
              aria-label={tr('漫游')}
              className={dockActionClass}
            >
              <Radio size={16} />
            </button>

            <div
              data-no-scrub
              className="relative cursor-auto"
              onMouseDown={(e) => e.stopPropagation()}
              onWheel={(e) => {
                if (!e.deltaY) return;
                const step = e.deltaY < 0 ? 0.06 : -0.06;
                setVolume((muted ? 0 : volume) + step);
              }}
            >
              <button
                type="button"
                onClick={() => togglePopover('volume')}
                title={tr('音量 {0}% (滚轮调节)', volumePercent)}
                aria-label={tr('音量')}
                aria-expanded={popover === 'volume'}
                className={dockActionClass}
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              {popover === 'volume' && (
                <div className="m3-volume-drawer m3-popover absolute bottom-[calc(100%+0.75rem)] left-1/2 -translate-x-1/2 flex flex-col items-center gap-3 w-14 pt-4 pb-2 rounded-full">
                  <span className="text-[11px] tabular-nums">{volumePercent}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={volumePercent}
                    aria-label={tr('音量')}
                    aria-valuetext={`${volumePercent}%`}
                    onChange={(e) => setVolume(e.currentTarget.valueAsNumber / 100)}
                    className="h-28 w-5 cursor-pointer accent-[var(--foreground)]"
                    style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
                  />
                  <button
                    type="button"
                    onClick={toggleMute}
                    title={muted ? tr('取消静音 (M)') : tr('静音 (M)')}
                    aria-pressed={muted}
                    className="size-9 rounded-full flex items-center justify-center hover:bg-[var(--accent)] cursor-pointer"
                  >
                    {muted ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  </button>
                </div>
              )}
            </div>

            {activeVariant?.provider === 'ytmusic' && (
              <button
                type="button"
                onClick={() => setShowVideoDrawer((v) => !v)}
                title={tr('画面')}
                aria-expanded={showVideoDrawer}
                className={dockActionClass}
              >
                <Video size={16} />
              </button>
            )}

            {activeTrack && (
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => togglePopover('queue')}
                title={queueLabel}
                aria-label={tr('队列')}
                aria-expanded={popover === 'queue'}
                className={dockActionClass}
              >
                <ListOrdered size={16} />
              </button>
            )}

            {activeTrack && onOpenNowPlaying && (
              <button
                type="button"
                onClick={onOpenNowPlaying}
                title={tr('展开播放页 (L)')}
                className={dockActionClass}
              >
                <Maximize2 size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
