import { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Heart,
  Loader2,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  CanonicalTrack,
  Playlist,
  ProviderId,
  RecommendationShelf,
  RecommendationsResponse,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { PROVIDER_UI_META, proxyImageUrl } from '../lib/api';
import { CoverArt } from './CoverArt';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { TrackTable, type TrackTableRow } from './TrackTable';

const CHART_SHELF_IDS = new Set([
  'qq_hot',
  'qq_new',
  'deezer_chart',
]);

function pickFeaturedShelves(
  shelves: RecommendationShelf[],
): RecommendationShelf[] {
  const chosen: RecommendationShelf[] = [];
  const usedProviders = new Set<string>();
  const usedIds = new Set<string>();

  for (const shelf of shelves) {
    if (shelf.tracks.length === 0) continue;
    if (shelf.provider !== 'mixed' && !usedProviders.has(shelf.provider)) {
      chosen.push(shelf);
      usedProviders.add(shelf.provider);
      usedIds.add(shelf.id);
      if (chosen.length >= 3) return chosen;
    }
  }

  for (const shelf of shelves) {
    if (shelf.tracks.length === 0 || usedIds.has(shelf.id)) continue;
    chosen.push(shelf);
    if (chosen.length >= 3) break;
  }

  return chosen;
}

function FeaturedHeroCard({
  shelf,
  kickerPrefix,
  onSelectPlatform,
  onPlayShelf,
  onInspectTrack,
  activeTrackId,
  isPlaying,
  onTogglePlay,
}: {
  shelf: RecommendationShelf;
  kickerPrefix: string;
  onSelectPlatform: (provider: ProviderId) => void;
  onPlayShelf: (shelf: RecommendationShelf) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
  activeTrackId?: string;
  isPlaying: boolean;
  onTogglePlay: () => void;
}) {
  const meta =
    shelf.provider !== 'mixed' ? PROVIDER_UI_META[shelf.provider] : null;
  const leadTrack = shelf.tracks[0];
  const backdropUrl = proxyImageUrl(leadTrack?.coverUrl);
  const topArtists = Array.from(
    new Set(
      shelf.tracks
        .slice(0, 6)
        .map((t) => t.artists[0])
        .filter(Boolean),
    ),
  )
    .slice(0, 3)
    .join('、');

  const isShelfPlaying =
    isPlaying &&
    Boolean(activeTrackId) &&
    shelf.tracks.some((t) => t.canonicalId === activeTrackId);

  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium text-[var(--muted-foreground)] mb-2 flex items-center gap-1.5 truncate px-0.5">
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: meta?.color ?? '#a3a3a3' }}
        />
        <span className="truncate">
          {kickerPrefix}
          {meta ? ` · ${meta.name}` : ''}
        </span>
      </div>

      <div
        onClick={() => {
          if (shelf.provider !== 'mixed') {
            onSelectPlatform(shelf.provider);
          } else if (leadTrack) {
            onInspectTrack(leadTrack);
          }
        }}
        className="relative h-[204px] rounded-[24px] overflow-hidden m3-hero-card cursor-pointer group flex flex-col justify-between bg-[#141d32]"
      >
        {backdropUrl && (
          <img
            src={backdropUrl}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover scale-115 blur-2xl opacity-55 saturate-150 pointer-events-none transition-transform duration-500 group-hover:scale-125"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/35 to-black/80"
        />

        {/* Upper Visual: Lead Artwork + Preview Lineup */}
        <div className="relative z-10 flex-1 px-4 pt-4 pb-2 flex items-center gap-3.5 min-h-0">
          {leadTrack && (
            <CoverArt
              src={leadTrack.coverUrl}
              alt={leadTrack.title}
              className="w-24 h-24 rounded-xl shrink-0 shadow-xl border border-white/15 transition-transform duration-300 group-hover:scale-[1.03]"
              iconSize={26}
            />
          )}

          <div className="min-w-0 flex-1 space-y-1.5">
            {shelf.tracks.slice(0, 3).map((t, i) => (
              <div key={t.canonicalId} className="min-w-0">
                <div className="text-[12px] font-medium text-white/95 truncate leading-tight">
                  <span className="font-mono text-[10px] text-white/50 mr-1.5">
                    0{i + 1}
                  </span>
                  {t.title}
                </div>
                <div className="text-[10.5px] text-white/65 truncate pl-5">
                  {t.artists.join(' / ')}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Frosted Caption Strip */}
        <div className="relative z-10 px-4 py-3 backdrop-blur-md bg-black/35 border-t border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-white truncate leading-snug">
              {shelf.title}
            </div>
            <div className="text-[11.5px] text-white/75 truncate mt-0.5">
              {topArtists ? `${topArtists} · ` : ''}
              {shelf.tracks.length} 首
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isShelfPlaying) {
                onTogglePlay();
              } else {
                onPlayShelf(shelf);
              }
            }}
            title={isShelfPlaying ? '暂停' : '播放'}
            className="w-9 h-9 rounded-full bg-white/92 text-zinc-900 hover:bg-white hover:scale-105 shadow-md flex items-center justify-center shrink-0 cursor-pointer transition-all"
          >
            {isShelfPlaying ? (
              <Pause size={15} fill="currentColor" />
            ) : (
              <Play size={15} fill="currentColor" className="ml-0.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function ShelfHeader({
  shelf,
  onPlayAll,
  rightControls,
}: {
  shelf: RecommendationShelf;
  onPlayAll: () => void;
  rightControls?: React.ReactNode;
}) {
  const meta =
    shelf.provider !== 'mixed' ? PROVIDER_UI_META[shelf.provider] : null;

  return (
    <div className="flex items-center justify-between gap-3 pb-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: meta?.color ?? '#a3a3a3' }}
        />
        <h2 className="text-[17px] font-semibold tracking-tight text-[var(--foreground)] truncate">
          {shelf.title}
        </h2>
        <span className="text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
          {shelf.tracks.length}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onPlayAll}
          className="h-7 px-2.5 rounded-full border border-[var(--border)] bg-[var(--card)]/80 hover:bg-[var(--accent)] shadow-xs text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 cursor-pointer transition-colors"
        >
          <Play size={10} fill="currentColor" />
          <span>播放</span>
        </button>
        {rightControls}
      </div>
    </div>
  );
}

function ArtworkCarouselShelf({
  shelf,
  savedIds,
  onInspectTrack,
  onToggleSave,
  onPlayShelfTrack,
}: {
  shelf: RecommendationShelf;
  savedIds: Set<string>;
  onInspectTrack: (track: CanonicalTrack) => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onPlayShelfTrack: (track: CanonicalTrack, shelf: RecommendationShelf) => void;
}) {
  const { activeTrack, isPlaying, togglePlay } = usePlayer();
  const trackRef = useRef<HTMLDivElement | null>(null);

  const scrollCarousel = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 520, behavior: 'smooth' });
  };

  return (
    <section>
      <ShelfHeader
        shelf={shelf}
        onPlayAll={() => {
          if (shelf.tracks[0]) {
            onPlayShelfTrack(shelf.tracks[0], shelf);
          }
        }}
        rightControls={
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={() => scrollCarousel(-1)}
              title="向左"
              className="h-7 w-7 rounded-full border border-[var(--border)] bg-[var(--card)]/70 hover:bg-[var(--accent)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer transition-colors"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel(1)}
              title="向右"
              className="h-7 w-7 rounded-full border border-[var(--border)] bg-[var(--card)]/70 hover:bg-[var(--accent)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer transition-colors"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        }
      />

      <div
        ref={trackRef}
        className="flex gap-4 overflow-x-auto m3-carousel-track pb-1 snap-x"
      >
        {shelf.tracks.map((track) => {
          const isCurrent = activeTrack?.canonicalId === track.canonicalId;
          const isSaved = savedIds.has(track.canonicalId);

          return (
            <div
              key={`${shelf.id}_${track.canonicalId}`}
              onClick={() => onInspectTrack(track)}
              onDoubleClick={() => onPlayShelfTrack(track, shelf)}
              className="w-[154px] sm:w-[168px] shrink-0 snap-start group cursor-pointer"
            >
              <div className="relative aspect-square w-full rounded-xl overflow-hidden m3-cover">
                <CoverArt
                  src={track.coverUrl}
                  alt={track.title}
                  className="w-full h-full rounded-xl transition-transform duration-300 group-hover:scale-[1.03]"
                  iconSize={28}
                />

                {/* Subtle hover scrim */}
                <div
                  aria-hidden="true"
                  className={`absolute inset-0 bg-black/25 transition-opacity pointer-events-none ${
                    isCurrent && isPlaying
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100'
                  }`}
                />

                {/* Quick Save Heart Top-Right */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSave(track);
                  }}
                  title={isSaved ? '取消收藏' : '收藏'}
                  className={`absolute top-2 right-2 w-7 h-7 rounded-full backdrop-blur-md flex items-center justify-center transition-opacity cursor-pointer ${
                    isSaved
                      ? 'opacity-100 bg-black/55 text-[var(--primary)]'
                      : 'opacity-0 group-hover:opacity-100 bg-black/55 text-white/90 hover:text-white'
                  }`}
                >
                  <Heart size={12} fill={isSaved ? 'currentColor' : 'none'} />
                </button>

                {/* Active EQ indicator bottom-left */}
                {isCurrent && isPlaying && (
                  <div className="absolute bottom-2.5 left-2.5 px-1.5 py-1 rounded-md bg-black/55 backdrop-blur-md pointer-events-none">
                    <span className="m3-eq" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                  </div>
                )}

                {/* Circular glass Play/Pause button bottom-right */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isCurrent) {
                      togglePlay();
                    } else {
                      onPlayShelfTrack(track, shelf);
                    }
                  }}
                  title={isCurrent && isPlaying ? '暂停' : '播放'}
                  className={`absolute bottom-2 right-2 w-8 h-8 rounded-full bg-black/65 hover:bg-black/80 backdrop-blur-md text-white shadow-md flex items-center justify-center transition-all cursor-pointer ${
                    isCurrent
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0'
                  }`}
                >
                  {isCurrent && isPlaying ? (
                    <Pause size={13} fill="currentColor" />
                  ) : (
                    <Play size={13} fill="currentColor" className="ml-0.5" />
                  )}
                </button>
              </div>

              <div
                className={`mt-2.5 text-[13px] font-medium truncate leading-snug ${
                  isCurrent
                    ? 'text-[var(--primary)]'
                    : 'text-[var(--foreground)]'
                }`}
              >
                {track.title}
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--muted-foreground)] truncate leading-snug">
                {track.artists.join(' / ')}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function RankedChartGridShelf({
  shelf,
  isExpanded,
  forceTable,
  selectedTrackId,
  savedIds,
  playlists,
  onToggleExpand,
  onInspectTrack,
  onToggleSave,
  onAddToPlaylist,
  onPlayShelfTrack,
}: {
  shelf: RecommendationShelf;
  isExpanded: boolean;
  forceTable: boolean;
  selectedTrackId?: string;
  savedIds: Set<string>;
  playlists: Playlist[];
  onToggleExpand: () => void;
  onInspectTrack: (track: CanonicalTrack) => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
  onPlayShelfTrack: (track: CanonicalTrack, shelf: RecommendationShelf) => void;
}) {
  const { activeTrack, isPlaying, togglePlay } = usePlayer();
  const preferred = shelf.provider !== 'mixed' ? shelf.provider : undefined;

  const fullTableRows: TrackTableRow[] = useMemo(
    () =>
      shelf.tracks.map((track) => ({
        key: `${shelf.id}_${track.canonicalId}`,
        track,
        preferredProvider: preferred,
      })),
    [shelf.id, shelf.tracks, preferred],
  );

  const showFullTable = forceTable || isExpanded;
  const gridTracks = shelf.tracks.slice(0, 12);

  return (
    <section>
      <ShelfHeader
        shelf={shelf}
        onPlayAll={() => {
          if (shelf.tracks[0]) {
            onPlayShelfTrack(shelf.tracks[0], shelf);
          }
        }}
        rightControls={
          !forceTable && shelf.tracks.length > 12 ? (
            <button
              type="button"
              onClick={onToggleExpand}
              className="h-7 px-2.5 rounded-full text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
            >
              {isExpanded ? '收起' : '全部'}
            </button>
          ) : undefined
        }
      />

      {showFullTable ? (
        <div className="m3-hark-panel rounded-[24px] p-2">
          <TrackTable
            rows={fullTableRows}
            selectedTrackId={selectedTrackId}
            savedIds={savedIds}
            playlists={playlists}
            onInspectTrack={onInspectTrack}
            onToggleSave={onToggleSave}
            onAddToPlaylist={onAddToPlaylist}
            queueTracks={shelf.tracks}
          />
        </div>
      ) : (
        <div className="m3-hark-panel rounded-[24px] p-2.5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4 gap-y-0.5">
          {gridTracks.map((track, idx) => {
            const isSelected = selectedTrackId === track.canonicalId;
            const isCurrent = activeTrack?.canonicalId === track.canonicalId;
            const isSaved = savedIds.has(track.canonicalId);

            return (
              <div
                key={`${shelf.id}_${track.canonicalId}`}
                onClick={() => onInspectTrack(track)}
                onDoubleClick={() => onPlayShelfTrack(track, shelf)}
                className={`group h-[58px] px-2.5 rounded-2xl flex items-center gap-3 cursor-pointer transition-colors ${
                  isSelected && !isCurrent
                    ? 'm3-row-selected'
                    : 'hover:bg-[var(--sidebar-row-hover)]'
                }`}
              >
                <span
                  className={`w-5 text-center text-[12px] font-mono tabular-nums shrink-0 ${
                    isCurrent
                      ? 'text-[var(--primary)] font-semibold'
                      : 'text-[var(--muted-foreground)]/70'
                  }`}
                >
                  {idx + 1}
                </span>

                <div className="relative w-11 h-11 shrink-0">
                  <CoverArt
                    src={track.coverUrl}
                    alt={track.title}
                    className="w-11 h-11 rounded-md"
                    iconSize={16}
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isCurrent) {
                        togglePlay();
                      } else {
                        onPlayShelfTrack(track, shelf);
                      }
                    }}
                    className={`absolute inset-0 rounded-md flex items-center justify-center text-white transition-opacity cursor-pointer ${
                      isCurrent && isPlaying
                        ? 'opacity-100 bg-black/45 group-hover:bg-black/55'
                        : 'opacity-0 group-hover:opacity-100 bg-black/55'
                    }`}
                  >
                    {isCurrent && isPlaying ? (
                      <>
                        <span className="m3-eq group-hover:hidden" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        <Pause
                          size={14}
                          fill="currentColor"
                          className="hidden group-hover:block"
                        />
                      </>
                    ) : (
                      <Play size={14} fill="currentColor" className="ml-0.5" />
                    )}
                  </button>
                </div>

                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[13px] font-medium truncate leading-snug ${
                      isCurrent
                        ? 'text-[var(--primary)]'
                        : 'text-[var(--foreground)]'
                    }`}
                  >
                    {track.title}
                  </div>
                  <div className="text-[11.5px] text-[var(--muted-foreground)] truncate leading-snug mt-0.5">
                    {track.artists.join(' / ')}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSave(track);
                  }}
                  title={isSaved ? '取消收藏' : '收藏'}
                  className={`p-1.5 rounded-md transition-opacity cursor-pointer shrink-0 ${
                    isSaved
                      ? 'opacity-100 text-[var(--primary)]'
                      : 'opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                  }`}
                >
                  <Heart size={13} fill={isSaved ? 'currentColor' : 'none'} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function RecommendView({
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  data,
  loading,
  error,
  playlists,
  selectedTrackId,
  savedIds,
  inspectorOpen,
  onToggleInspector,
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
  loading: boolean;
  error: string | null;
  playlists: Playlist[];
  selectedTrackId?: string;
  savedIds: Set<string>;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onRefresh: () => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
}) {
  const { activeTrack, isPlaying, playTrack, togglePlay } = usePlayer();
  const [filter, setFilter] = useState<'all' | ProviderId>('all');
  const [expandedShelves, setExpandedShelves] = useState<
    Record<string, boolean>
  >({});

  const availableProviders = useMemo(() => {
    if (!data) return [];
    const seen = new Set<ProviderId>();
    const out: ProviderId[] = [];
    for (const s of data.shelves) {
      if (s.provider !== 'mixed' && !seen.has(s.provider)) {
        seen.add(s.provider);
        out.push(s.provider);
      }
    }
    return out;
  }, [data]);

  const effectiveFilter =
    filter === 'all' || availableProviders.includes(filter) ? filter : 'all';

  const visibleShelves: RecommendationShelf[] = useMemo(() => {
    if (!data) return [];
    if (effectiveFilter === 'all') return data.shelves;
    return data.shelves.filter((s) => s.provider === effectiveFilter);
  }, [data, effectiveFilter]);

  const featuredShelves = useMemo(() => {
    if (effectiveFilter !== 'all' || visibleShelves.length < 2) return [];
    return pickFeaturedShelves(visibleShelves);
  }, [effectiveFilter, visibleShelves]);

  const toggleExpand = (shelfId: string) => {
    setExpandedShelves((prev) => ({ ...prev, [shelfId]: !prev[shelfId] }));
  };

  const playShelfTrack = (
    track: CanonicalTrack,
    shelf: RecommendationShelf,
  ) => {
    const preferred = shelf.provider !== 'mixed' ? shelf.provider : undefined;
    playTrack(track, preferred, shelf.tracks);
    onInspectTrack(track);
  };

  const pageTitle =
    effectiveFilter === 'all'
      ? '推荐'
      : PROVIDER_UI_META[effectiveFilter]?.name ?? effectiveFilter;

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-transparent">
      {/* Clean Minimal Top Window Bar */}
      <header
        style={
          !inspectorOpen
            ? {
                paddingRight:
                  'max(1.5rem, var(--workspace-native-controls-inset))',
              }
            : undefined
        }
        className="relative h-[var(--workspace-topbar-height)] pl-5 pr-6 lg:pr-8 flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        <div className="flex items-center gap-2 min-w-0 text-[13px]">
          {!sidebarOpen && !compactMode && (
            <button
              type="button"
              onClick={onToggleSidebar}
              title="展开侧栏 (⌘B)"
              className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
            >
              <PanelLeft size={16} strokeWidth={1.85} />
            </button>
          )}
          {compactMode && onOpenPalette && (
            <button
              type="button"
              onClick={onOpenPalette}
              title="全局搜索与命令 (⌘K)"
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
            onClick={onRefresh}
            disabled={loading}
            title="刷新"
            className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center disabled:opacity-45 cursor-pointer no-drag"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>

          {!compactMode && (
            <button
              type="button"
              onClick={onToggleInspector}
              title={inspectorOpen ? '收起详情' : '展开详情'}
              className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer no-drag ${
                inspectorOpen
                  ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                  : 'm3-hark-orb-btn'
              }`}
            >
              <PanelRight size={15.5} strokeWidth={1.85} />
            </button>
          )}
        </div>
      </header>

      {/* Wide Editorial Scroll Canvas */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[var(--workspace-content-max-width)] mx-auto px-6 lg:px-8 pt-2 pb-12">
          {/* Editorial Page Header + Platform Pills */}
          <div className="pb-4 mb-7 border-b border-[var(--border)] flex flex-wrap items-end justify-between gap-4">
            <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-[var(--foreground)] leading-none">
              {pageTitle}
            </h1>

            {availableProviders.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-drag pb-0.5">
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className={`h-8 px-3.5 rounded-full text-[12px] shrink-0 cursor-pointer m3-press ${
                    effectiveFilter === 'all'
                      ? 'm3-hark-cta font-medium'
                      : 'm3-hark-action-btn text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  全部
                </button>
                {availableProviders.map((pid) => {
                  const meta = PROVIDER_UI_META[pid];
                  const active = effectiveFilter === pid;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => setFilter(pid)}
                      className={`h-8 px-3.5 rounded-full text-[12px] shrink-0 inline-flex items-center gap-1.5 cursor-pointer m3-press ${
                        active
                          ? 'm3-hark-cta font-medium'
                          : 'm3-hark-action-btn text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: active
                            ? 'currentColor'
                            : meta?.color ?? '#a3a3a3',
                        }}
                      />
                      <span>{meta?.name ?? pid}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <div className="mb-6 px-3.5 py-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
              {error}
            </div>
          )}

          {!data && loading && (
            <div className="flex items-center justify-center py-24 gap-2 text-xs text-[var(--muted-foreground)]">
              <Loader2 size={14} className="animate-spin" />
              <span>加载中...</span>
            </div>
          )}

          {data && visibleShelves.length === 0 && !loading && (
            <div className="flex flex-col items-center justify-center py-24 gap-2 text-xs text-[var(--muted-foreground)]">
              <Compass size={18} className="opacity-35" />
              <span>暂无推荐</span>
            </div>
          )}

          {visibleShelves.length > 0 && (
            <div className="space-y-9">
              {/* Section A: Apple Music Featured Hero Editorial Row */}
              {featuredShelves.length >= 2 && (
                <section>
                  <div className="flex items-center justify-between pb-3">
                    <h2 className="text-[17px] font-semibold tracking-tight text-[var(--foreground)]">
                      精选
                    </h2>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                    {featuredShelves.map((shelf, idx) => (
                      <FeaturedHeroCard
                        key={`hero_${shelf.id}`}
                        shelf={shelf}
                        kickerPrefix={
                          idx === 0
                            ? '精选'
                            : idx === 1
                              ? '榜单'
                              : '推荐'
                        }
                        onSelectPlatform={(pid) => setFilter(pid)}
                        onPlayShelf={(s) => {
                          if (s.tracks[0]) playShelfTrack(s.tracks[0], s);
                        }}
                        onInspectTrack={onInspectTrack}
                        activeTrackId={activeTrack?.canonicalId}
                        isPlaying={isPlaying}
                        onTogglePlay={togglePlay}
                      />
                    ))}
                  </div>
                </section>
              )}

              {/* Section B: Alternating Artwork Carousels & Ranked Chart Grids */}
              {visibleShelves.map((shelf, idx) => {
                const isChart = CHART_SHELF_IDS.has(shelf.id);
                const useRankedGrid =
                  effectiveFilter === 'all'
                    ? isChart && shelf.id !== 'qq_new'
                    : isChart || idx % 2 === 1;

                if (useRankedGrid) {
                  return (
                    <RankedChartGridShelf
                      key={shelf.id}
                      shelf={shelf}
                      isExpanded={Boolean(expandedShelves[shelf.id])}
                      forceTable={effectiveFilter !== 'all'}
                      selectedTrackId={selectedTrackId}
                      savedIds={savedIds}
                      playlists={playlists}
                      onToggleExpand={() => toggleExpand(shelf.id)}
                      onInspectTrack={onInspectTrack}
                      onToggleSave={onToggleSave}
                      onAddToPlaylist={onAddToPlaylist}
                      onPlayShelfTrack={playShelfTrack}
                    />
                  );
                }

                return (
                  <ArtworkCarouselShelf
                    key={shelf.id}
                    shelf={shelf}
                    savedIds={savedIds}
                    onInspectTrack={onInspectTrack}
                    onToggleSave={onToggleSave}
                    onPlayShelfTrack={playShelfTrack}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
