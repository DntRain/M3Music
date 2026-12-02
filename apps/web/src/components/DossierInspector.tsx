import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Heart,
  Loader2,
  MessageSquare,
  Music,
  Pause,
  Play,
  RefreshCw,
  ThumbsUp,
  X,
} from 'lucide-react';
import {
  exportLrc,
  type CanonicalTrack,
  type SourceVariant,
  type TrackDossier,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { PROVIDER_UI_META, formatDuration } from '../lib/api';
import { CoverArt } from './CoverArt';

type InspectorTab = 'lyrics' | 'info' | 'comments';

function shortKindTag(kind: SourceVariant['playbackKind']): string {
  if (kind === 'preview') return '30s';
  if (kind === 'external') return 'Web';
  return 'Full';
}

export function DossierInspector({
  compactMode = false,
  width,
  onResizeWidth,
  onResetWidth,
  track,
  dossier,
  loading,
  error,
  onClose,
  onRefresh,
  isSaved,
  onToggleSave,
}: {
  compactMode?: boolean;
  width: number;
  onResizeWidth: (next: number) => void;
  onResetWidth: () => void;
  track: CanonicalTrack | null;
  dossier: TrackDossier | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  isSaved: boolean;
  onToggleSave: (track: CanonicalTrack) => void;
}) {
  const {
    activeTrack,
    activeVariant,
    currentTimeMs,
    isPlaying,
    playTrack,
    togglePlay,
    seekTo,
  } = usePlayer();

  const [tab, setTab] = useState<InspectorTab>('lyrics');
  const [selectedLyricId, setSelectedLyricId] = useState('');
  const [showOrig, setShowOrig] = useState(true);
  const [showTrans, setShowTrans] = useState(true);
  const [showRoma, setShowRoma] = useState(true);
  const [offsetMs, setOffsetMs] = useState(0);
  const [copied, setCopied] = useState(false);

  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const displayTrack = dossier?.track ?? track;
  const lyricsList = dossier?.lyrics ?? [];
  const commentsList = dossier?.comments ?? [];

  useEffect(() => {
    setOffsetMs(0);
    if (lyricsList.length > 0) {
      setSelectedLyricId(lyricsList[0].id);
    } else {
      setSelectedLyricId('');
    }
  }, [track?.canonicalId, lyricsList.length]);

  const activeBundle =
    lyricsList.find((l) => l.id === selectedLyricId) ?? lyricsList[0] ?? null;

  const isSamePlayingTrack =
    Boolean(displayTrack) &&
    activeTrack?.canonicalId === displayTrack?.canonicalId;

  const activeLineIndex = useMemo(() => {
    if (!activeBundle?.synced || !isSamePlayingTrack) return -1;
    const adjustedMs = currentTimeMs + offsetMs;
    let idx = -1;
    for (let i = 0; i < activeBundle.lines.length; i += 1) {
      const t = activeBundle.lines[i].timeMs;
      if (t !== undefined && t <= adjustedMs) {
        idx = i;
      }
    }
    return idx;
  }, [activeBundle, isSamePlayingTrack, currentTimeMs, offsetMs]);

  useEffect(() => {
    if (activeLineIndex < 0 || tab !== 'lyrics') return;
    const container = lyricsScrollRef.current;
    const el = lineRefs.current[activeLineIndex];
    if (container && el) {
      const targetTop =
        el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: 'smooth',
      });
    }
  }, [activeLineIndex, tab]);

  const handleCopyLrc = async () => {
    if (!activeBundle) return;
    await navigator.clipboard
      .writeText(exportLrc(activeBundle.lines, showTrans))
      .catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.min(500, Math.max(280, startWidth - (ev.clientX - startX)));
      onResizeWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    if (!compactMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compactMode, onClose]);

  return (
    <aside
      style={compactMode ? undefined : { width }}
      className={
        compactMode
          ? 'fixed inset-0 z-50 w-full h-full min-h-0 flex flex-col bg-[#f5f5f7] dark:bg-[#161618] m3-stage-enter'
          : 'relative z-20 h-full min-h-0 shrink-0 m3-inspector-pane flex flex-col'
      }
    >
      {/* Left Edge Resize Rail (Wide Split Mode Only) */}
      {!compactMode && (
        <div
          onPointerDown={startResize}
          onDoubleClick={onResetWidth}
          className="absolute inset-y-0 -left-0.5 w-1 cursor-col-resize hover:bg-[var(--primary)]/40 transition-colors z-10"
        />
      )}

      {/* Hark Pill Tabs Header */}
      <header
        style={{
          paddingRight: 'max(0.75rem, var(--workspace-native-controls-inset))',
        }}
        className="h-[var(--workspace-topbar-height)] pl-3.5 flex items-center justify-between gap-2 shrink-0 drag-region"
      >
        <div className="m3-hark-switcher p-0.5 rounded-full inline-flex items-center gap-0.5 no-drag">
          {(
            [
              ['lyrics', '歌词'],
              ['info', '信息'],
              ['comments', '热评'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`h-7 px-3 rounded-full text-xs cursor-pointer m3-press ${
                tab === id
                  ? 'm3-hark-tab-active font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {displayTrack && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              title="刷新"
              className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer m3-press"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="关闭"
            className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer m3-press"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {!displayTrack ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-xs text-[var(--muted-foreground)] gap-2">
          <Music size={18} className="opacity-35" />
          <span>未选择曲目</span>
        </div>
      ) : (
        <>
          {/* Compact Track Header */}
          <div className="px-4 py-3.5 border-b border-[var(--border)] flex items-center gap-3.5 shrink-0">
            <CoverArt
              src={displayTrack.coverUrl}
              alt={displayTrack.title}
              className="w-11 h-11 rounded-lg"
              iconSize={16}
            />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium truncate text-[var(--foreground)]">
                {displayTrack.title}
              </div>
              <div className="text-[11px] text-[var(--muted-foreground)] truncate mt-0.5">
                {displayTrack.artists.join(' / ')}
                {displayTrack.album ? ` · ${displayTrack.album}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  isSamePlayingTrack ? togglePlay() : playTrack(displayTrack)
                }
                title={isSamePlayingTrack && isPlaying ? '暂停' : '播放'}
                className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
              >
                {isSamePlayingTrack && isPlaying ? (
                  <Pause size={13} fill="currentColor" />
                ) : (
                  <Play size={13} fill="currentColor" className="ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onToggleSave(displayTrack)}
                title={isSaved ? '取消收藏' : '收藏'}
                className={`h-7 w-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                  isSaved
                    ? 'text-[var(--primary)] hover:bg-[var(--accent)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                }`}
              >
                <Heart size={13} fill={isSaved ? 'currentColor' : 'none'} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
            {loading && !dossier && (
              <div className="flex items-center justify-center py-14">
                <Loader2
                  size={15}
                  className="animate-spin text-[var(--muted-foreground)]"
                />
              </div>
            )}

            {error && (
              <div className="m-4 px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
                {error}
              </div>
            )}

            {/* LYRICS */}
            {tab === 'lyrics' && !loading && (
              <div className="flex-1 flex flex-col min-h-0">
                {lyricsList.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center py-12 text-xs text-[var(--muted-foreground)] gap-2">
                    <Music size={16} className="opacity-35" />
                    <span>暂无歌词</span>
                  </div>
                ) : (
                  <>
                    <div className="px-4 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2 text-[11px] shrink-0">
                      <select
                        value={activeBundle?.id ?? ''}
                        onChange={(e) => setSelectedLyricId(e.target.value)}
                        className="h-6 max-w-[160px] px-1.5 rounded bg-[var(--card)] border border-[var(--border)] text-[11px] text-[var(--foreground)] focus:outline-none truncate"
                      >
                        {lyricsList.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.providerLabel}
                          </option>
                        ))}
                      </select>

                      {activeBundle && (
                        <div className="flex items-center gap-1 font-mono text-[var(--muted-foreground)]">
                          <button
                            type="button"
                            onClick={() => setShowOrig((v) => !v)}
                            className={`px-1.5 py-0.5 rounded cursor-pointer ${
                              showOrig
                                ? 'bg-[var(--accent)] text-[var(--foreground)]'
                                : ''
                            }`}
                          >
                            原
                          </button>
                          {activeBundle.hasTranslation && (
                            <button
                              type="button"
                              onClick={() => setShowTrans((v) => !v)}
                              className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                showTrans
                                  ? 'bg-[var(--accent)] text-[var(--foreground)]'
                                  : ''
                              }`}
                            >
                              译
                            </button>
                          )}
                          {activeBundle.hasRomaji && (
                            <button
                              type="button"
                              onClick={() => setShowRoma((v) => !v)}
                              className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                showRoma
                                  ? 'bg-[var(--accent)] text-[var(--foreground)]'
                                  : ''
                              }`}
                            >
                              罗
                            </button>
                          )}

                          {activeBundle.synced && (
                            <>
                              <button
                                type="button"
                                onClick={() => setOffsetMs((v) => v - 200)}
                                className="px-1 py-0.5 rounded hover:bg-[var(--accent)] cursor-pointer"
                              >
                                -
                              </button>
                              <span className="text-[10px]">
                                {offsetMs === 0 ? '0' : offsetMs}
                              </span>
                              <button
                                type="button"
                                onClick={() => setOffsetMs((v) => v + 200)}
                                className="px-1 py-0.5 rounded hover:bg-[var(--accent)] cursor-pointer"
                              >
                                +
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={handleCopyLrc}
                            title="Copy"
                            className="p-1 rounded hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
                          >
                            {copied ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        </div>
                      )}
                    </div>

                    {activeBundle && (
                      <div
                        ref={lyricsScrollRef}
                        className="relative flex-1 overflow-y-auto px-5 py-5 space-y-3.5"
                      >
                        {activeBundle.lines.map((line, i) => {
                          const isActive = i === activeLineIndex;
                          const clickable =
                            activeBundle.synced &&
                            line.timeMs !== undefined &&
                            isSamePlayingTrack;

                          return (
                            <button
                              key={`${i}_${line.timeMs ?? 'p'}`}
                              ref={(el) => {
                                lineRefs.current[i] = el;
                              }}
                              type="button"
                              onClick={() => {
                                if (clickable && line.timeMs !== undefined) {
                                  seekTo(Math.max(0, line.timeMs - offsetMs));
                                }
                              }}
                              className={`w-full text-left pl-2.5 py-0.5 border-l-2 transition-colors ${
                                clickable
                                  ? 'cursor-pointer hover:text-[var(--foreground)]'
                                  : 'cursor-default'
                              } ${
                                isActive
                                  ? 'border-[var(--primary)] text-[var(--foreground)]'
                                  : 'border-transparent text-[var(--muted-foreground)]'
                              }`}
                            >
                              {showOrig && (
                                <div
                                  className={`leading-relaxed ${
                                    isActive
                                      ? 'text-[14px] font-semibold text-[var(--foreground)]'
                                      : 'text-[13px]'
                                  }`}
                                >
                                  {line.text}
                                </div>
                              )}
                              {showRoma && line.romaji && (
                                <div className="text-[11px] font-mono opacity-75 mt-0.5">
                                  {line.romaji}
                                </div>
                              )}
                              {showTrans && line.translation && (
                                <div className="text-xs opacity-85 mt-0.5">
                                  {line.translation}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* INFO */}
            {tab === 'info' && (
              <div className="divide-y divide-[var(--border)]">
                <section className="p-4 space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--muted-foreground)] pb-0.5">
                    音源
                  </div>
                  {displayTrack.sources.map((variant) => {
                    const meta = PROVIDER_UI_META[variant.provider];
                    const isCur =
                      isSamePlayingTrack &&
                      activeVariant?.provider === variant.provider &&
                      activeVariant?.providerTrackId ===
                        variant.providerTrackId;
                    return (
                      <div
                        key={`${variant.provider}_${variant.providerTrackId}`}
                        className={`h-8 px-2.5 rounded-md flex items-center justify-between gap-2 ${
                          isCur
                            ? 'bg-[var(--accent)]'
                            : 'hover:bg-[var(--sidebar-row-hover)]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: meta?.color ?? '#a3a3a3',
                            }}
                          />
                          <span className="text-xs text-[var(--foreground)] truncate">
                            {meta?.name ?? variant.provider}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--muted-foreground)]">
                            {shortKindTag(variant.playbackKind)}
                          </span>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {variant.playbackKind !== 'external' && (
                            <button
                              type="button"
                              onClick={() =>
                                playTrack(displayTrack, variant.provider)
                              }
                              title="播放"
                              className="h-6 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer"
                            >
                              <Play size={11} fill="currentColor" />
                            </button>
                          )}
                          {variant.externalUrl && (
                            <a
                              href={variant.externalUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="h-6 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]"
                            >
                              <ExternalLink size={11} />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </section>

                {dossier && (
                  <section className="p-4 space-y-2.5">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                      {[
                        { label: 'ISRC', value: dossier.isrc },
                        {
                          label: 'BPM',
                          value: dossier.bpm ? String(dossier.bpm) : undefined,
                        },
                        {
                          label: 'ReplayGain',
                          value:
                            dossier.replayGainDb !== undefined
                              ? `${dossier.replayGainDb} dB`
                              : undefined,
                        },
                        { label: '发行', value: dossier.releaseDate },
                        { label: '厂牌', value: dossier.recordLabel },
                        { label: '语种', value: dossier.language },
                        {
                          label: '时长',
                          value: formatDuration(displayTrack.durationMs),
                        },
                      ]
                        .filter((item) => Boolean(item.value))
                        .map((item) => (
                          <div key={item.label} className="min-w-0">
                            <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                              {item.label}
                            </div>
                            <div className="text-xs text-[var(--foreground)] truncate mt-0.5">
                              {item.value}
                            </div>
                          </div>
                        ))}
                    </div>
                  </section>
                )}

                {dossier && dossier.credits.length > 0 && (
                  <section className="p-4 space-y-1.5 text-xs">
                    <div className="text-[11px] font-medium text-[var(--muted-foreground)] pb-0.5">
                      制作
                    </div>
                    {dossier.credits.map((c, idx) => (
                      <div
                        key={`${c.role}_${c.name}_${idx}`}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="text-[var(--muted-foreground)] capitalize">
                          {c.role}
                        </span>
                        <span className="text-[var(--foreground)] text-right">
                          {c.name}
                        </span>
                      </div>
                    ))}
                  </section>
                )}

                {dossier &&
                  (dossier.genres.length > 0 ||
                    dossier.tags.length > 0 ||
                    dossier.intro ||
                    dossier.wikiSummary) && (
                    <section className="p-4 space-y-2.5">
                      {(dossier.genres.length > 0 ||
                        dossier.tags.length > 0) && (
                        <div className="flex flex-wrap gap-1.5">
                          {dossier.genres.map((g) => (
                            <span
                              key={`g_${g}`}
                              className="px-2 py-0.5 rounded bg-[var(--accent)] text-[11px] text-[var(--foreground)]"
                            >
                              {g}
                            </span>
                          ))}
                          {dossier.tags.map((t) => (
                            <span
                              key={`t_${t}`}
                              className="px-2 py-0.5 rounded bg-[var(--accent)] text-[11px] text-[var(--muted-foreground)]"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}

                      {(dossier.intro || dossier.wikiSummary) && (
                        <p className="text-xs leading-relaxed text-[var(--muted-foreground)] whitespace-pre-wrap">
                          {dossier.intro || dossier.wikiSummary}
                        </p>
                      )}
                    </section>
                  )}
              </div>
            )}

            {/* COMMENTS */}
            {tab === 'comments' && !loading && (
              <div>
                {commentsList.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-xs text-[var(--muted-foreground)] gap-2">
                    <MessageSquare size={16} className="opacity-35" />
                    <span>暂无热评</span>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {commentsList.map((comment) => (
                      <div key={comment.id} className="p-4 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                          <span className="font-medium text-[var(--foreground)]/80 truncate">
                            {comment.author}
                            {comment.location ? ` · ${comment.location}` : ''}
                          </span>
                          <span className="flex items-center gap-1 font-mono shrink-0">
                            <ThumbsUp size={10} />
                            {comment.likedCount.toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[13px] leading-relaxed text-[var(--foreground)] whitespace-pre-wrap">
                          {comment.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
