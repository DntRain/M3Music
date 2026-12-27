import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Heart,
  Loader2,
  Maximize2,
  MessageSquare,
  Music,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  ThumbsUp,
  X,
} from 'lucide-react';
import {
  exportLrc,
  type CanonicalTrack,
  type LyricBundle,
  type SourceVariant,
  type TrackDossier,
} from '@m3/shared';
import { usePlayer, usePlayerTime } from '../contexts/PlayerContext';
import { PROVIDER_UI_META, formatDuration } from '../lib/api';
import { tr } from '../lib/i18n';
import { currentLyricIndex } from '../lib/lyrics';
import { CoverArt } from './CoverArt';
import { ProviderIcon } from './ProviderIcon';

const TrackCat = lazy(() => import('./TrackCat'));

export interface TrackCardProps {
  track: CanonicalTrack;
  dossier: TrackDossier | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  isSaved: boolean;
  onToggleSave: (track: CanonicalTrack) => void;
  onStartRadio: (track: CanonicalTrack) => void;
}

export function TrackDetailsDialog(props: TrackCardProps & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-label={tr('歌曲详情')}
      onCancel={props.onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      className="@container m-auto w-[min(42rem,94vw)] max-h-[90dvh] rounded-[28px] bg-[#f5f5f7] dark:bg-[#1d1d1f] text-[var(--foreground)] shadow-xl backdrop:bg-black/30"
    >
      <TrackCard {...props} />
    </dialog>
  );
}

function LiveLyric({
  bundle,
  active,
  offsetMs,
  loading,
  error,
}: {
  bundle?: LyricBundle;
  active: boolean;
  offsetMs: number;
  loading: boolean;
  error: string | null;
}) {
  const { currentTimeMs } = usePlayerTime();
  const index = active ? currentLyricIndex(bundle, currentTimeMs + offsetMs) : -1;
  const line =
    active && bundle?.synced
      ? bundle.lines[index]
      : bundle?.lines.find((item) => item.text.trim());
  const text = loading
    ? tr('加载中…')
    : error
      ? tr('歌词加载失败')
      : line?.text.trim() || (bundle?.lines.length ? '♪ · · ·' : tr('暂无歌词'));

  return (
    <span
      className="mt-1 block truncate text-xs leading-snug @min-[560px]:text-[14px] text-[var(--foreground)]/70"
      title={text}
    >
      {text}
    </span>
  );
}

type TrackTab = 'lyrics' | 'info' | 'comments';

export function TrackCard({
  track,
  dossier,
  loading,
  error,
  onRefresh,
  isSaved,
  onToggleSave,
  onStartRadio,
  onFindSimilar,
  onOpenNowPlaying,
  onClose,
}: TrackCardProps & {
  onFindSimilar?: () => void;
  onOpenNowPlaying?: () => void;
  onClose?: () => void;
}) {
  const { activeTrack, isPlaying, playTrack, togglePlay } = usePlayer();
  const [expanded, setExpanded] = useState(Boolean(onClose));
  const [tab, setTab] = useState<TrackTab>('lyrics');
  const [selectedLyricId, setSelectedLyricId] = useState('');
  const [offsetMs, setOffsetMs] = useState(0);
  const detailsId = useId();
  const displayTrack = dossier?.track ?? track;
  const active = activeTrack?.canonicalId === track.canonicalId;
  const playing = active && isPlaying;
  const lyrics = dossier?.lyrics.filter((item) => item.lines.length) ?? [];
  const bundle = lyrics.find((item) => item.id === selectedLyricId) ?? lyrics[0];
  const toggleExpanded = () => setExpanded((open) => !open);
  const expandLabel = expanded ? tr('收起详情') : tr('展开详情');

  useEffect(() => {
    setSelectedLyricId('');
    setOffsetMs(0);
  }, [track.canonicalId]);

  return (
    <section className="m3-focus-track relative rounded-[22px] @min-[560px]:rounded-[24px] px-3 @min-[560px]:px-4">
      {!onClose && (
        <Suspense fallback={null}>
          <TrackCat playing={playing} />
        </Suspense>
      )}
      <div className="flex items-center gap-2 @min-[560px]:gap-5">
        <button
          type="button"
          onClick={onClose ? undefined : toggleExpanded}
          disabled={Boolean(onClose)}
          title={onClose ? undefined : expandLabel}
          aria-expanded={expanded}
          aria-controls={detailsId}
          className="flex items-center text-left gap-3 @min-[560px]:gap-4 min-w-0 flex-1 enabled:cursor-pointer"
        >
          <span className="m3-focus-cover relative shrink-0 rounded-xl @min-[560px]:rounded-[14px]">
            <CoverArt
              src={displayTrack.coverUrl}
              alt=""
              className="size-full rounded-[inherit] shadow-sm"
              iconSize={24}
            />
            {playing && (
              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-full bg-black/60 backdrop-blur-xs">
                <span className="m3-eq" aria-hidden>
                  <span />
                  <span />
                  <span />
                </span>
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-1.5 @min-[560px]:gap-2 leading-tight">
              <span
                className="truncate text-[15px] @min-[560px]:text-[18px] font-semibold tracking-tight"
                title={displayTrack.title}
              >
                {displayTrack.title}
              </span>
              {displayTrack.artists.length > 0 && (
                <span
                  className="max-w-[40%] shrink-0 truncate text-xs @min-[560px]:text-[14px] text-[var(--muted-foreground)]"
                  title={displayTrack.artists.join(' / ')}
                >
                  {displayTrack.artists.join(' / ')}
                </span>
              )}
            </span>
            <LiveLyric
              bundle={bundle}
              active={active}
              offsetMs={offsetMs}
              loading={loading}
              error={error}
            />
          </span>
        </button>
        <div className="flex items-center gap-1.5 @min-[560px]:gap-2 shrink-0">
          {onFindSimilar && (
            <button
              type="button"
              onClick={onFindSimilar}
              title={tr('找相似')}
              aria-label={tr('找相似')}
              className="size-9 @min-[560px]:size-10 rounded-full m3-hark-action-btn flex items-center justify-center cursor-pointer"
            >
              <Sparkles size={17} />
            </button>
          )}
          <button
            type="button"
            onClick={() => (active ? togglePlay() : playTrack(displayTrack))}
            title={playing ? tr('暂停') : tr('播放')}
            aria-label={playing ? tr('暂停') : tr('播放')}
            className="size-9 @min-[560px]:size-11 rounded-full m3-hark-cta flex items-center justify-center cursor-pointer"
          >
            {playing ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={16} fill="currentColor" className="ml-0.5" />
            )}
          </button>
          {active && onOpenNowPlaying && (
            <button
              type="button"
              onClick={onOpenNowPlaying}
              title={tr('展开播放页 (L)')}
              aria-label={tr('展开播放页')}
              className="hidden @min-[460px]:flex size-9 @min-[560px]:size-10 rounded-full m3-hark-action-btn items-center justify-center cursor-pointer"
            >
              <Maximize2 size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose ?? toggleExpanded}
            title={onClose ? tr('关闭') : expandLabel}
            aria-label={onClose ? tr('关闭') : expandLabel}
            aria-expanded={onClose ? undefined : expanded}
            aria-controls={onClose ? undefined : detailsId}
            className="size-8 @min-[560px]:size-10 rounded-full grid place-items-center cursor-pointer hover:bg-[var(--accent)]"
          >
            {onClose ? (
              <X size={18} />
            ) : (
              <ChevronDown
                size={19}
                className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
              />
            )}
          </button>
        </div>
      </div>
      <div id={detailsId} hidden={!expanded}>
        {expanded && (
          <div className="mt-2.5 border-t border-[var(--border)]">
            <div className="flex items-center justify-between gap-2 flex-wrap pt-2 pb-1">
              <div className="flex items-center gap-4 @min-[480px]:gap-6">
                {(
                  [
                    ['lyrics', tr('歌词')],
                    ['info', tr('歌曲信息')],
                    ['comments', tr('网友评论')],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    aria-pressed={tab === id}
                    className={`h-8 border-b-2 text-[13px] cursor-pointer transition-colors ${
                      tab === id
                        ? 'border-current text-[var(--foreground)] font-semibold'
                        : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 text-[var(--muted-foreground)]">
                <button
                  type="button"
                  onClick={() => onToggleSave(displayTrack)}
                  title={isSaved ? tr('取消收藏') : tr('收藏')}
                  className="size-8 rounded-full grid place-items-center hover:bg-[var(--accent)] cursor-pointer"
                >
                  <Heart size={15} fill={isSaved ? 'currentColor' : 'none'} />
                </button>
                <button
                  type="button"
                  onClick={() => onStartRadio(displayTrack)}
                  title={tr('以此歌开启相似漫游')}
                  className="size-8 rounded-full grid place-items-center hover:bg-[var(--accent)] cursor-pointer"
                >
                  <Radio size={16} />
                </button>
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  title={tr('刷新')}
                  className="size-8 rounded-full grid place-items-center hover:bg-[var(--accent)] cursor-pointer disabled:opacity-45"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>
            {error && (
              <div role="alert" className="p-3 text-xs text-rose-500 wrap-anywhere">
                {error}
                <button
                  type="button"
                  onClick={onRefresh}
                  className="ml-2 underline cursor-pointer"
                >
                  {tr('重试')}
                </button>
              </div>
            )}
            {(!error || tab === 'info') && (
              <div
                key={track.canonicalId + tab}
                className="h-[clamp(12rem,38dvh,24rem)] overflow-y-auto"
              >
                {tab === 'info' ? (
                  <TrackInfo displayTrack={displayTrack} dossier={dossier} />
                ) : loading ? (
                  <div className="grid h-full place-items-center">
                    <Loader2 size={16} className="animate-spin" />
                  </div>
                ) : tab === 'lyrics' ? (
                  <TrackLyrics
                    lyricsList={lyrics}
                    activeBundle={bundle}
                    isSamePlayingTrack={active}
                    offsetMs={offsetMs}
                    setOffsetMs={setOffsetMs}
                    setSelectedLyricId={setSelectedLyricId}
                  />
                ) : (
                  <TrackComments commentsList={dossier?.comments ?? []} />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function TrackLyrics({
  lyricsList,
  activeBundle,
  isSamePlayingTrack,
  offsetMs,
  setOffsetMs,
  setSelectedLyricId,
}: {
  lyricsList: LyricBundle[];
  activeBundle?: LyricBundle;
  isSamePlayingTrack: boolean;
  offsetMs: number;
  setOffsetMs: React.Dispatch<React.SetStateAction<number>>;
  setSelectedLyricId: (id: string) => void;
}) {
  const { seekTo } = usePlayer();
  const { currentTimeMs } = usePlayerTime();
  const [showOrig, setShowOrig] = useState(true);
  const [showTrans, setShowTrans] = useState(true);
  const [showRoma, setShowRoma] = useState(true);
  const [copied, setCopied] = useState(false);
  const [following, setFollowing] = useState(true);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const activeLineIndex = isSamePlayingTrack
    ? currentLyricIndex(activeBundle, currentTimeMs + offsetMs)
    : -1;

  useEffect(() => {
    const container = lyricsScrollRef.current;
    const el = lineRefs.current[activeLineIndex];
    if (!container || !following) return;
    container.scrollTo({
      top: el
        ? Math.max(0, el.offsetTop - (container.clientHeight - el.clientHeight) / 2)
        : 0,
      behavior: 'smooth',
    });
  }, [activeLineIndex, activeBundle, showOrig, showTrans, showRoma, following]);

  const pauseFollowing = () => {
    if (isSamePlayingTrack && activeBundle?.synced) setFollowing(false);
  };

  const handleCopyLrc = async () => {
    if (!activeBundle) return;
    await navigator.clipboard
      .writeText(exportLrc(activeBundle.lines, showTrans))
      .catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="relative h-full flex flex-col">
      {!activeBundle?.lines.length ? (
        <div className="flex-1 flex flex-col items-center justify-center py-12 text-xs text-[var(--muted-foreground)] gap-2">
          <Music size={16} className="opacity-35" />
          <span>{tr('暂无歌词')}</span>
        </div>
      ) : (
        <>
          <div className="py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
            <select
              aria-label={tr('歌词源')}
              value={activeBundle.id}
              onChange={(e) => {
                setFollowing(true);
                setOffsetMs(0);
                setSelectedLyricId(e.target.value);
              }}
              className="h-6 max-w-[160px] bg-transparent text-xs text-[var(--muted-foreground)] cursor-pointer truncate"
            >
              {lyricsList.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.providerLabel}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 font-mono text-[var(--muted-foreground)]">
              <button
                type="button"
                onClick={() => setShowOrig((v) => !v)}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  showOrig ? 'bg-[var(--accent)] text-[var(--foreground)]' : ''
                }`}
              >
                {tr('原')}
              </button>
              {activeBundle.hasTranslation && (
                <button
                  type="button"
                  onClick={() => setShowTrans((v) => !v)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    showTrans ? 'bg-[var(--accent)] text-[var(--foreground)]' : ''
                  }`}
                >
                  {tr('译')}
                </button>
              )}
              {activeBundle.hasRomaji && (
                <button
                  type="button"
                  onClick={() => setShowRoma((v) => !v)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    showRoma ? 'bg-[var(--accent)] text-[var(--foreground)]' : ''
                  }`}
                >
                  {tr('罗')}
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
                  <span className="text-[10px]">{offsetMs === 0 ? '0' : offsetMs}</span>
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
                title={tr('复制')}
                className="p-1 rounded hover:bg-[var(--accent)] hover:text-[var(--foreground)] cursor-pointer"
              >
                {copied ? <Check size={11} /> : <Copy size={11} />}
              </button>
            </div>
          </div>

          <div
            ref={lyricsScrollRef}
            onWheel={pauseFollowing}
            onTouchMove={pauseFollowing}
            className="relative flex-1 overflow-y-auto py-3 space-y-3 wrap-anywhere"
          >
            {activeBundle.lines.map((line, i) => {
              const isActive = i === activeLineIndex;
              const clickable =
                activeBundle.synced && line.timeMs !== undefined && isSamePlayingTrack;

              return (
                <button
                  key={`${i}_${line.timeMs ?? 'p'}`}
                  ref={(el) => {
                    lineRefs.current[i] = el;
                  }}
                  type="button"
                  onClick={() => {
                    if (clickable && line.timeMs !== undefined) {
                      setFollowing(true);
                      seekTo(Math.max(0, line.timeMs - offsetMs));
                    }
                  }}
                  aria-current={isActive || undefined}
                  disabled={!clickable}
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
                    <div className="text-xs opacity-85 mt-0.5">{line.translation}</div>
                  )}
                </button>
              );
            })}
          </div>
          {!following && (
            <button
              type="button"
              onClick={() => setFollowing(true)}
              className="absolute bottom-3 right-3 rounded-full px-3 py-1.5 m3-hark-cta shadow-sm text-xs cursor-pointer"
            >
              {tr('回到当前歌词')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function shortKindTag(kind: SourceVariant['playbackKind']): string {
  if (kind === 'preview') return '30s';
  if (kind === 'external') return 'Web';
  return 'Full';
}

function TrackInfo({
  displayTrack,
  dossier,
}: {
  displayTrack: CanonicalTrack;
  dossier: TrackDossier | null;
}) {
  const { activeVariant, activeTrack, playTrack } = usePlayer();
  const isSamePlayingTrack = activeTrack?.canonicalId === displayTrack.canonicalId;
  return (
    <div className="divide-y divide-[var(--border)]">
      <section className="py-3 space-y-1.5">
        <div className="text-[11px] font-medium text-[var(--muted-foreground)] pb-0.5">
          {tr('音源')}
        </div>
        {displayTrack.sources.map((variant) => {
          const meta = PROVIDER_UI_META[variant.provider];
          const isCur =
            isSamePlayingTrack &&
            activeVariant?.provider === variant.provider &&
            activeVariant?.providerTrackId === variant.providerTrackId;
          return (
            <div
              key={`${variant.provider}_${variant.providerTrackId}`}
              className={`h-8 px-2.5 rounded-md flex items-center justify-between gap-2 ${
                isCur ? 'bg-[var(--accent)]' : 'hover:bg-[var(--sidebar-row-hover)]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <ProviderIcon provider={variant.provider} size={14} />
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
                    onClick={() => playTrack(displayTrack, variant.provider)}
                    title={tr('播放')}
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

      <section className="py-3 space-y-2.5">
        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
          {[
            { label: tr('歌手'), value: displayTrack.artists.join(' / ') },
            { label: tr('所属专辑'), value: displayTrack.album },
            { label: 'ISRC', value: dossier?.isrc ?? displayTrack.isrc },
            {
              label: 'BPM',
              value: dossier?.bpm ? String(dossier.bpm) : undefined,
            },
            {
              label: 'ReplayGain',
              value:
                dossier?.replayGainDb !== undefined
                  ? `${dossier.replayGainDb} dB`
                  : undefined,
            },
            { label: tr('发行'), value: dossier?.releaseDate },
            { label: tr('厂牌'), value: dossier?.recordLabel },
            { label: tr('语种'), value: dossier?.language },
            {
              label: tr('时长'),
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

      {dossier && dossier.credits.length > 0 && (
        <section className="py-3 space-y-1.5 text-xs">
          <div className="text-[11px] font-medium text-[var(--muted-foreground)] pb-0.5">
            {tr('制作')}
          </div>
          {dossier.credits.map((c, idx) => (
            <div
              key={`${c.role}_${c.name}_${idx}`}
              className="flex items-center justify-between gap-2"
            >
              <span className="text-[var(--muted-foreground)] capitalize">{c.role}</span>
              <span className="text-[var(--foreground)] text-right">{c.name}</span>
            </div>
          ))}
        </section>
      )}

      {dossier &&
        (dossier.genres.length > 0 ||
          dossier.tags.length > 0 ||
          dossier.intro ||
          dossier.wikiSummary) && (
          <section className="py-3 space-y-2.5">
            {(dossier.genres.length > 0 || dossier.tags.length > 0) && (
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
              <p className="text-xs leading-relaxed text-[var(--muted-foreground)] whitespace-pre-wrap wrap-anywhere">
                {dossier.intro || dossier.wikiSummary}
              </p>
            )}
          </section>
        )}
    </div>
  );
}

function TrackComments({ commentsList }: { commentsList: TrackDossier['comments'] }) {
  return (
    <div>
      {commentsList.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-xs text-[var(--muted-foreground)] gap-2">
          <MessageSquare size={16} className="opacity-35" />
          <span>{tr('暂无评论')}</span>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border)]">
          {commentsList.map((comment) => (
            <div key={`${comment.provider}:${comment.id}`} className="py-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span className="font-medium text-[var(--foreground)]/80 truncate">
                  <ProviderIcon
                    provider={comment.provider}
                    size={12}
                    className="mr-1.5 align-middle"
                  />
                  {comment.author}
                  {comment.location ? ` · ${comment.location}` : ''}
                  {comment.createdAt ? ` · ${comment.createdAt}` : ''}
                </span>
                <span className="flex items-center gap-1 font-mono shrink-0">
                  <ThumbsUp size={10} />
                  {comment.likedCount.toLocaleString()}
                </span>
              </div>
              <p className="text-[13px] leading-relaxed text-[var(--foreground)] whitespace-pre-wrap wrap-anywhere">
                {comment.content}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
