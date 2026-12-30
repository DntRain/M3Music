import { startTransition, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Heart,
  Loader2,
  PanelLeft,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkle,
} from 'lucide-react';
import type {
  CanonicalTrack,
  Playlist,
  ProviderId,
  ProviderPublicState,
  QQPersonalFeed,
  RecommendationShelf,
  RecommendationsResponse,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { api, formatDuration, PROVIDER_UI_META } from '../lib/api';
import { tr, trackCount } from '../lib/i18n';
import { dailySpotlight, localDay, PREVIEW_SIZE, recommendationFeed } from '../lib/recommendations';
import { CoverArt } from './CoverArt';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { ProviderIcon } from './ProviderIcon';
import { TrackTable } from './TrackTable';

type Section = 'featured' | 'charts' | 'new';
type TrackActions = Pick<
  ComponentProps<typeof TrackTable>,
  'selectedTrackId' | 'savedIds' | 'playlists' | 'onToggleSave' | 'onAddToPlaylist' | 'onInspectTrack'
>;

const circleButton = 'm3-hark-action-btn rounded-full grid place-items-center shrink-0 cursor-pointer';
const heading = 'text-[17px] font-semibold tracking-tight';

function Spotlight({
  track,
  choices,
  playing,
  saved,
  onChoose,
  onPlay,
  onSave,
}: {
  track: CanonicalTrack;
  choices: CanonicalTrack[];
  playing: boolean;
  saved: boolean;
  onChoose: (track: CanonicalTrack) => void;
  onPlay: () => void;
  onSave: () => void;
}) {
  const index = choices.indexOf(track);
  const next = choices[(index + 1) % choices.length];
  return (
    <section className="m3-spotlight">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.14em] opacity-80">
          <Sparkle size={14} fill="currentColor" />
          {tr('今日主打')}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 className="m3-spotlight-title" title={track.title}>{track.title}</h2>
          <div className="mt-2 flex items-center gap-2 text-[13px] opacity-70">
            <span className="truncate" title={track.artists.join(' / ')}>
              {track.artists.join(' / ')}
            </span>
            {!!track.durationMs && (
              <span className="shrink-0 tabular-nums">·　{formatDuration(track.durationMs)}</span>
            )}
          </div>
        </div>
        <div className="mt-4 @min-[540px]:mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onPlay}
            className="m3-hark-cta h-9 px-4 rounded-full inline-flex items-center justify-center gap-1.5 font-medium text-[13px] cursor-pointer"
          >
            {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
            {playing ? tr('暂停') : tr('播放')}
          </button>
          <button
            type="button"
            onClick={onSave}
            title={saved ? tr('取消收藏') : tr('收藏')}
            aria-pressed={saved}
            className={`${circleButton} size-9`}
          >
            <Heart size={16} fill={saved ? 'currentColor' : 'none'} />
          </button>
          {choices.length > 1 && (
            <div className="flex items-center @min-[480px]:ml-1.5 @max-[480px]:basis-full">
              {choices.map((choice) => (
                <button
                  key={choice.canonicalId}
                  type="button"
                  title={choice.title}
                  aria-label={tr('切换主打至《{0}》', choice.title)}
                  aria-pressed={choice === track}
                  onClick={() => onChoose(choice)}
                  className="py-2 px-1 cursor-pointer rounded-full"
                >
                  <span className={`block h-1.5 rounded-full bg-current motion-safe:transition-[width,opacity] ${choice === track ? 'w-4' : 'w-1.5 opacity-35'}`} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <button
        type="button"
        className="m3-record"
        title={choices.length > 1 ? tr('切换主打至《{0}》', next.title) : undefined}
        aria-label={choices.length > 1 ? tr('切换主打至《{0}》', next.title) : track.title}
        disabled={choices.length === 1}
        onClick={() => onChoose(next)}
      >
        <span className="m3-record-disc" aria-hidden="true">
          <CoverArt src={track.coverUrl} alt="" className="size-[35%] rounded-full" borderless />
        </span>
        <CoverArt
          key={track.canonicalId}
          src={track.coverUrl}
          alt=""
          className="m3-record-sleeve size-full rounded-[5%]"
          iconSize={42}
        />
      </button>
    </section>
  );
}

function CoverStrip({
  tracks,
  onChoose,
  playOnClick,
}: {
  tracks: CanonicalTrack[];
  playOnClick: boolean;
  onChoose: (track: CanonicalTrack) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const scroll = (direction: number) => {
    const el = strip.current;
    if (!el) return;
    const end = el.scrollWidth - el.clientWidth;
    const left = direction > 0 && el.scrollLeft >= end - 1
      ? 0
      : direction < 0 && el.scrollLeft <= 1
        ? end
        : el.scrollLeft + direction * el.clientWidth;
    el.scrollTo({ left, behavior: 'auto' });
  };

  return (
    <section className="m3-recommend-covers">
      <div className="flex items-center justify-between gap-2">
        <h2 className={heading}>{tr('值得一听')}</h2>
        <div className="m3-strip-arrows flex gap-1.5">
          {([-1, 1] as const).map((direction) => (
            <button
              key={direction}
              type="button"
              title={direction < 0 ? tr('向左') : tr('向右')}
              onClick={() => scroll(direction)}
              className={`${circleButton} size-7`}
            >
              {direction < 0 ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
            </button>
          ))}
        </div>
      </div>
      <div ref={strip} className="m3-cover-strip m3-carousel-track motion-safe:scroll-smooth">
        {tracks.map((track) => (
          <button
            key={track.canonicalId}
            type="button"
            onClick={() => onChoose(track)}
            title={tr(playOnClick ? '播放《{0}》' : '切换主打至《{0}》', track.title)}
            className="min-w-0 snap-start cursor-pointer text-left group rounded-xl focus-visible:outline-offset-[-2px]"
          >
            <CoverArt
              src={track.coverUrl}
              alt=""
              className="aspect-square w-full rounded-xl motion-safe:transition-transform group-hover:-translate-y-0.5"
              iconSize={28}
            />
            <span className="mt-2 block text-[13px] font-medium truncate">{track.title}</span>
            <span className="block text-xs opacity-65 truncate">{track.artists.join(' / ')}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function SongList({
  title,
  tracks,
  actions,
  shelf,
  onSeeAll,
}: {
  title: string;
  tracks: CanonicalTrack[];
  actions: TrackActions;
  shelf?: RecommendationShelf;
  onSeeAll?: () => void;
}) {
  const { playTrack } = usePlayer();
  const provider = shelf?.provider === 'mixed' ? undefined : shelf?.provider;
  const rows = (onSeeAll ? tracks.slice(0, PREVIEW_SIZE) : tracks).map((track, index) => ({
    key: `${track.canonicalId}_${index}`,
    track,
    preferredProvider: provider,
    rank: shelf ? index + 1 : undefined,
  }));

  return (
    <section>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className={`${heading} min-w-0 truncate`} title={title}>{title}</h2>
        {!onSeeAll && (
          <span className="text-xs tabular-nums mr-auto shrink-0 opacity-60">
            {trackCount(tracks.length)}
          </span>
        )}
        {onSeeAll ? (
          <button
            type="button"
            onClick={onSeeAll}
            className="flex items-center gap-1 h-8 text-xs opacity-65 hover:opacity-100 cursor-pointer"
          >
            {tr('全部')} <ChevronRight size={14} />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              playTrack(tracks[0], provider, tracks);
              actions.onInspectTrack(tracks[0]);
            }}
            className="m3-hark-cta inline-flex items-center gap-1.5 px-3 h-8 rounded-full text-xs shrink-0 cursor-pointer"
          >
            <Play size={12} fill="currentColor" />
            {tr('播放全部')}
          </button>
        )}
      </div>
      <TrackTable {...actions} rows={rows} queueTracks={tracks} />
    </section>
  );
}

function useQQFeed(kind: QQPersonalFeed, provider?: ProviderPublicState) {
  const [retry, setRetry] = useState(0);
  const [feed, setFeed] = useState<{
    provider: ProviderPublicState;
    day: number;
    retry: number;
    expires: number;
    tracks: CanonicalTrack[];
  }>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const day = localDay(new Date());
  const current = feed && feed.provider === provider && feed.day === day ? feed : undefined;
  const tracks = current?.tracks ?? [];
  const loading = Boolean(provider && (pending || (!current && !error)));

  useEffect(() => {
    if (!provider || (current?.retry === retry && current.expires > Date.now())) {
      setPending(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setPending(true);
    setError('');
    api.getQQPersonalTracks(kind, retry > (current?.retry ?? 0), signal)
      .then((res) => {
        if (signal.aborted) return;
        setFeed({
          provider, day, retry, tracks: res.tracks,
          expires: kind === 'daily' ? Infinity : Date.now() + 10 * 60_000,
        });
      })
      .catch((err) => { if (!signal.aborted) setError(tr(err.message)); })
      .finally(() => { if (!signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [kind, provider, retry, day, current]);

  return { tracks, error, loading, refresh: () => setRetry((n) => n + 1) };
}

function QQPersonalSection({ provider, actions, daily }: {
  provider: ProviderPublicState;
  actions: TrackActions;
  daily: ReturnType<typeof useQQFeed>;
}) {
  const { playTrack } = usePlayer();
  const [tab, setTab] = useState<QQPersonalFeed>('daily');
  const [expanded, setExpanded] = useState(false);
  const radio = tab === 'radio';
  const station = useQQFeed('radio', radio ? provider : undefined);
  const { tracks, error, loading, refresh } = radio ? station : daily;

  return (
    <section aria-label={tr('QQ音乐')} aria-busy={loading}>
      <div className="flex items-center flex-wrap gap-2 mb-2">
        <div className="flex items-center gap-2 mr-auto">
          <ProviderIcon provider="qqmusic" size={19} />
          {(['daily', 'radio'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={tab === kind}
              onClick={() => { setTab(kind); setExpanded(false); }}
              className="cursor-pointer py-1.5 px-1 text-sm opacity-55 hover:opacity-100 aria-pressed:opacity-100 aria-pressed:font-semibold"
            >
              {kind === 'daily' ? tr('每日推荐') : tr('猜你喜欢')}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 ml-auto">
          {(radio || error) && (
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="inline-flex items-center gap-1 text-xs h-8 px-1 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              {error ? tr('重试') : tr('换一批')}
            </button>
          )}
          {tracks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                playTrack(tracks[0], 'qqmusic', tracks);
                actions.onInspectTrack(tracks[0]);
              }}
              className="m3-hark-cta inline-flex items-center gap-1.5 px-3 h-8 rounded-full text-xs cursor-pointer"
            >
              <Play size={12} fill="currentColor" />
              {tr('播放全部')} · {tracks.length}
            </button>
          )}
        </div>
      </div>
      {loading && !tracks.length && <div role="status" aria-label={tr('加载中…')} className="py-6"><Loader2 size={18} className="mx-auto animate-spin opacity-60" /></div>}
      {error && <p role="alert" className="text-xs py-3 opacity-75">{error}</p>}
      {tracks.length > 0 && (
        <TrackTable
          {...actions}
          rows={(expanded ? tracks : tracks.slice(0, PREVIEW_SIZE)).map((track) => ({
            track, preferredProvider: 'qqmusic', key: track.sources[0].providerTrackId,
          }))}
          queueTracks={tracks}
        />
      )}
      {tracks.length > PREVIEW_SIZE && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1.5 mx-auto px-3 py-2 text-xs opacity-70 hover:opacity-100 cursor-pointer"
        >
          {expanded ? tr('收起') : tr('查看全部 {0} 首', tracks.length)}
          <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
        </button>
      )}
    </section>
  );
}

function Charts({ shelves, actions }: { shelves: RecommendationShelf[]; actions: TrackActions }) {
  const [filter, setFilter] = useState<ProviderId | 'all'>('all');
  const [selected, setSelected] = useState<string>();
  const providers = [...new Set(shelves.map((s) => s.provider).filter((p) => p !== 'mixed'))];
  const currentFilter = filter !== 'all' && providers.includes(filter) ? filter : 'all';
  const visible = shelves.filter((s) => currentFilter === 'all' || s.provider === currentFilter);
  const active = visible.find((s) => s.id === selected) ?? visible[0];

  return (
    <div className="space-y-5">
      {providers.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {(['all', ...providers] as const).map((pid) => (
            <button
              key={pid}
              type="button"
              onClick={() => setFilter(pid)}
              aria-pressed={currentFilter === pid}
              className={`shrink-0 h-7 px-3 rounded-full text-xs cursor-pointer ${currentFilter === pid ? 'm3-hark-cta' : 'm3-hark-action-btn'}`}
            >
              {pid === 'all' ? tr('全部') : PROVIDER_UI_META[pid].name}
            </button>
          ))}
        </div>
      )}
      {visible.length > 1 && (
        <div className="grid grid-cols-2 @min-[600px]:grid-cols-3 gap-2">
          {visible.map((shelf) => (
            <button
              type="button"
              key={shelf.id}
              onClick={() => setSelected(shelf.id)}
              title={tr(shelf.title)}
              aria-pressed={active === shelf}
              className="flex items-center gap-2 p-1 pr-2 rounded-xl text-left cursor-pointer bg-[var(--accent)] hover:bg-[var(--sidebar-row-hover)] aria-pressed:ring-1 aria-pressed:ring-current/50"
            >
              <CoverArt src={shelf.tracks[0].coverUrl} alt="" className="size-10 rounded-lg" />
              <span className="text-xs font-medium line-clamp-2 wrap-anywhere">{tr(shelf.title)}</span>
            </button>
          ))}
        </div>
      )}
      <SongList key={active.id} title={tr(active.title)} tracks={active.tracks} shelf={active} actions={actions} />
    </div>
  );
}

export function RecommendView({
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  data,
  qqProvider,
  loading,
  error,
  playlists,
  selectedTrackId,
  savedIds,
  onRefresh,
  onToggleSave,
  onAddToPlaylist,
  onInspectTrack,
}: {
  compactMode?: boolean;
  onSelectTopMode?: (mode: TopCapsuleMode) => void;
  onOpenPalette?: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  data: RecommendationsResponse | null;
  qqProvider?: ProviderPublicState;
  loading: boolean;
  error: string | null;
  playlists: Playlist[];
  selectedTrackId?: string;
  savedIds: Set<string>;
  onRefresh: () => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
}) {
  const { activeTrack, isPlaying, playTrack, togglePlay } = usePlayer();
  const [section, setSection] = useState<Section>('featured');
  const [selectedId, setSelectedId] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const day = localDay(new Date());
  const { shelves, picks, newTracks } = useMemo(
    () => recommendationFeed(data?.shelves ?? [], day),
    [data, day],
  );
  const provider = qqProvider?.enabled && qqProvider.account?.hasPersonalRecommendations
    ? qqProvider : undefined;
  const daily = useQQFeed('daily', provider);
  const dailyPicks = useMemo(() => dailySpotlight(daily.tracks), [daily.tracks]);
  const personalized = Boolean(provider && dailyPicks.length);
  const lineup = personalized ? dailyPicks : picks;
  const featured = lineup.find((track) => track.canonicalId === selectedId) ?? lineup[0];
  const choices = lineup.slice(0, 5);
  if (featured && !choices.includes(featured)) choices[choices.length - 1] = featured;
  const others = picks.filter((track) => track.canonicalId !== featured?.canonicalId);
  const preview = newTracks.filter((track) => track.canonicalId !== featured?.canonicalId);
  const actions = { selectedTrackId, savedIds, playlists, onInspectTrack, onToggleSave, onAddToPlaylist };

  const personal = provider
    ? <QQPersonalSection key="personal" provider={provider} actions={actions} daily={daily} />
    : null;
  const selectSection = (next: Section) => {
    startTransition(() => setSection(next));
    scroller.current?.scrollTo({ top: 0 });
  };
  const chooseTrack = (track: CanonicalTrack) => {
    setSelectedId(track.canonicalId);
    scroller.current?.scrollTo({ top: 0 });
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0">
      <header
        className="relative m3-workspace-header flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        <div className="flex items-center gap-2 min-w-0 text-[13px]">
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
      </header>
      <div ref={scroller} className="flex-1 overflow-y-auto">
        <div className="@container max-w-[var(--workspace-content-max-width)] mx-auto px-4 sm:px-6 lg:px-8 pt-2 pb-12">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <h1 className="text-[23px] @min-[720px]:text-[27px] font-semibold tracking-tight">
              {tr('推荐')}
            </h1>
            <nav aria-label={tr('推荐')} className="ml-auto flex items-center gap-3 @min-[480px]:gap-5">
              {([['featured', tr('精选')], ['charts', tr('榜单')], ['new', tr('新歌')]] as const).map(([id, label]) => (
                <button
                  type="button"
                  key={id}
                  onClick={() => selectSection(id)}
                  aria-pressed={section === id}
                  className="relative py-2 text-[13px] opacity-60 hover:opacity-100 cursor-pointer aria-pressed:opacity-100 aria-pressed:font-semibold"
                >
                  {label}
                  {section === id && <span className="absolute left-1/2 -translate-x-1/2 bottom-0 h-0.5 w-4 rounded-full bg-current" />}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (section === 'featured' && featured) {
                    chooseTrack(lineup[(lineup.indexOf(featured) + 1) % lineup.length]);
                  }
                  onRefresh();
                }}
                title={tr('刷新')}
                disabled={loading}
                className={`${circleButton} size-8 disabled:opacity-45`}
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              </button>
            </nav>
          </div>

          {error && (
            <div role="alert" className="mb-5 text-rose-500 text-xs wrap-anywhere">{error}</div>
          )}
          {section === 'featured' && personal && (!featured || (daily.loading && !personalized)) ? (
            <div className="space-y-6 @min-[800px]:space-y-8">
              {daily.loading && (
                <div aria-hidden="true" className="m3-spotlight">
                  <div className="space-y-4">
                    <div className="h-3 w-20 bg-current opacity-[0.09] rounded-full" />
                    <div className="h-8 w-4/5 bg-current opacity-[0.09] rounded-xl" />
                    <div className="h-3 w-1/2 bg-current opacity-[0.09] rounded-full" />
                  </div>
                  <div className="m3-record bg-current opacity-[0.09] -rotate-5" />
                </div>
              )}
              {personal}
            </div>
          ) : !featured || (section !== 'featured' && !shelves.length) ? (
            <div className="flex items-center justify-center py-24 gap-2 text-xs opacity-65">
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Compass size={18} />}
              {loading ? tr('加载中…') : tr('暂无榜单数据')}
            </div>
          ) : section === 'charts' ? (
            <Charts shelves={shelves} actions={actions} />
          ) : section === 'new' ? (
            newTracks.length > 0 ? (
              <SongList title={tr('新歌速递')} tracks={newTracks} actions={actions} />
            ) : (
              <p className="text-center text-sm py-20 opacity-65">{tr('暂无新歌，试试其他榜单。')}</p>
            )
          ) : (
            <div className="space-y-6 @min-[800px]:space-y-8">
              <Spotlight
                track={featured}
                choices={choices}
                playing={activeTrack?.canonicalId === featured.canonicalId && isPlaying}
                saved={savedIds.has(featured.canonicalId)}
                onChoose={chooseTrack}
                onPlay={() => {
                  if (activeTrack?.canonicalId === featured.canonicalId) {
                    togglePlay();
                  } else {
                    const queue = [featured, ...lineup.filter((track) => track !== featured)];
                    playTrack(featured, personalized ? 'qqmusic' : undefined, queue);
                    onInspectTrack(featured);
                  }
                }}
                onSave={() => onToggleSave(featured)}
              />
              {personal}
              {others.length > 0 && (
                <CoverStrip
                  tracks={others}
                  playOnClick={personalized}
                  onChoose={personalized ? (track) => {
                    playTrack(track, undefined, others);
                    onInspectTrack(track);
                  } : chooseTrack}
                />
              )}
              {preview.length > 0 ? (
                <SongList
                  title={tr('新歌速递')}
                  tracks={preview}
                  actions={actions}
                  onSeeAll={() => selectSection('new')}
                />
              ) : shelves.length > 0 ? (
                <SongList
                  title={tr(shelves[0].title)}
                  tracks={shelves[0].tracks}
                  shelf={shelves[0]}
                  actions={actions}
                  onSeeAll={() => selectSection('charts')}
                />
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
