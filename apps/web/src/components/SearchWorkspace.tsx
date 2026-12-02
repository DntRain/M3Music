import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  Disc,
  Disc3,
  ExternalLink,
  FolderHeart,
  FolderPlus,
  Headphones,
  Heart,
  Layers,
  Link2,
  List,
  ListEnd,
  ListPlus,
  Loader2,
  Maximize2,
  Music2,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  User,
  X,
} from 'lucide-react';
import {
  detectMusicUrl,
  looksLikeNaturalLanguageQuery,
  normalizeTrackText,
  type AiChatConfigPublic,
  type CanonicalTrack,
  type GeminiThinkingLevel,
  type Playlist,
  type ProviderId,
  type ProviderPublicState,
  type SearchEntityResponse,
  type SearchEntityTracksResponse,
  type SearchEntityType,
  type SourceVariant,
  type UnifiedSearchResponse,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import {
  PROVIDER_UI_META,
  api,
  formatDuration,
  proxyImageUrl,
} from '../lib/api';
import { ChatMarkdown } from './ChatMarkdown';
import { CoverArt } from './CoverArt';
import { HarkClock } from './HarkClock';
import {
  EMPTY_PRO_SEARCH_FIELDS,
  ProSearchConsole,
  buildStructuredSearchQuery,
  type ProSearchFields,
} from './ProSearchConsole';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { ProviderBadge } from './ProviderBadge';
import {
  buildSourcePreset,
  detectActivePreset,
  type ChatMessageRecord,
  type SearchSession,
  type SourceSelection,
} from './SourceModelPicker';
import {
  HighlightText,
  TrackTable,
  VERSION_LABELS,
  type TrackTableRow,
} from './TrackTable';

function formatShortModelLabel(model?: string): string {
  const m = (model || '').trim().toLowerCase();
  if (!m || m === 'fast') return 'Quick Fast';
  if (m === 'balanced') return 'Quick Balanced';
  if (m === 'smart') return 'Quick Smart';
  if (m === 'advanced') return 'Quick Advanced';
  const base = (model || '').includes('/')
    ? (model || '').split('/').pop() || (model || '')
    : model || 'Quick Fast';
  return base;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5 || hour >= 22) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function formatChatDayDivider(ts: number): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toDateString();
  }
}

const HANDOFF_STEPS = [
  '理解语境与氛围...',
  '检索跨平台曲库...',
  '整理推荐面板...',
];

function ChatComposerCard({
  input,
  onInputChange,
  onSend,
  onAbort,
  loading,
  includeNowPlaying,
  onToggleIncludeNowPlaying,
  activeTrack,
  placeholder,
}: {
  input: string;
  onInputChange: (v: string) => void;
  onSend: (text: string) => void;
  onAbort: () => void;
  loading: boolean;
  includeNowPlaying: boolean;
  onToggleIncludeNowPlaying: () => void;
  activeTrack: CanonicalTrack | null;
  placeholder: string;
}) {
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }, [input]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!loading && input.trim()) {
          onSend(input.trim());
        }
      }}
      className="m3-hark-composer w-full max-w-[var(--composer-max-width)] mx-auto min-h-[48px] pl-4 pr-1.5 py-1.5 flex items-end gap-2"
    >
      <textarea
        ref={taRef}
        rows={1}
        value={input}
        onChange={(e) => onInputChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!loading && input.trim()) {
              onSend(input.trim());
            }
          }
        }}
        placeholder={placeholder}
        className="flex-1 min-w-0 min-h-[36px] max-h-[144px] py-[7px] resize-none overflow-y-auto m3-no-scrollbar bg-transparent text-[15px] leading-[22px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
      />

      <div className="flex items-center gap-1.5 shrink-0 pb-[1px]">
        <button
          type="button"
          onClick={onToggleIncludeNowPlaying}
          title={
            includeNowPlaying
              ? activeTrack
                ? `已关联正在播放：${activeTrack.title}`
                : '已开启关联当前播放'
              : '点击关联当前播放曲目'
          }
          className={`h-9 rounded-full text-[12px] inline-flex items-center cursor-pointer transition-colors min-w-0 m3-press ${
            includeNowPlaying && activeTrack
              ? 'px-3 gap-1.5 bg-[var(--foreground)]/[0.08] text-[var(--foreground)]'
              : includeNowPlaying
                ? 'w-9 justify-center bg-[var(--foreground)]/[0.08] text-[var(--foreground)]'
                : 'w-9 justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
          }`}
        >
          <Music2 size={14} className="shrink-0" />
          {includeNowPlaying && activeTrack && (
            <span className="truncate max-w-[108px]">{activeTrack.title}</span>
          )}
        </button>

        {loading ? (
          <button
            type="button"
            onClick={onAbort}
            title="停止生成"
            className="w-9 h-9 rounded-full m3-hark-cta flex items-center justify-center cursor-pointer shrink-0"
          >
            <Square size={10.5} fill="currentColor" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim()}
            title="发送 (Enter)"
            className="w-9 h-9 rounded-full m3-hark-cta disabled:opacity-25 flex items-center justify-center cursor-pointer shrink-0"
          >
            <ArrowUp size={15.5} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </form>
  );
}

function ChatMusicPanel({
  message,
  savedIds,
  selectedTrackId,
  onInspectTrack,
  onToggleSave,
  onSavePlaylist,
}: {
  message: ChatMessageRecord;
  savedIds: Set<string>;
  selectedTrackId?: string;
  onInspectTrack: (track: CanonicalTrack) => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onSavePlaylist: (
    messageId: string,
    name: string,
    tracks: CanonicalTrack[],
  ) => Promise<void>;
}) {
  const { activeTrack, isPlaying, playTrack, togglePlay, enqueueTrack, playNextTrack } =
    usePlayer();
  const [queuedAll, setQueuedAll] = useState(false);
  const [savingPlaylist, setSavingPlaylist] = useState(false);

  const tracks = message.tracks ?? [];
  if (tracks.length === 0) return null;

  const panelTitle = message.action?.playlistName || 'AI 精选';
  const leadBackdropUrl = proxyImageUrl(tracks[0]?.coverUrl);

  const handleQueueAll = () => {
    for (const t of tracks) {
      enqueueTrack(t);
    }
    setQueuedAll(true);
    setTimeout(() => setQueuedAll(false), 2200);
  };

  const handleSaveAsPlaylist = async () => {
    if (savingPlaylist || message.savedPlaylistName) return;
    setSavingPlaylist(true);
    try {
      await onSavePlaylist(
        message.id,
        message.action?.playlistName || `AI 歌单 ${new Date().toLocaleDateString()}`,
        tracks,
      );
    } finally {
      setSavingPlaylist(false);
    }
  };

  return (
    <div className="m3-hark-panel rounded-[24px] overflow-hidden">
      <div className="relative px-4.5 py-3.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 overflow-hidden">
        {leadBackdropUrl && (
          <img
            src={leadBackdropUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-14"
          />
        )}
        <div className="relative z-10 flex items-center gap-2 min-w-0">
          <span className="text-[13.5px] font-medium text-[var(--foreground)] truncate">
            {panelTitle}
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[var(--muted-foreground)] shrink-0">
            {tracks.length} 首
          </span>
        </div>

        <div className="relative z-10 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              playTrack(tracks[0], undefined, tracks);
              onInspectTrack(tracks[0]);
            }}
            className="h-7.5 px-3 rounded-full m3-hark-cta text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Play size={10} fill="currentColor" className="ml-0.5" />
            <span>Play</span>
          </button>

          <button
            type="button"
            onClick={handleQueueAll}
            className="h-7 px-2.5 rounded-full m3-hark-action-btn text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
          >
            {queuedAll ? <Check size={11} /> : <ListPlus size={11} />}
            <span>{queuedAll ? 'Queued' : 'Queue'}</span>
          </button>

          {tracks.length >= 2 && (
            <button
              type="button"
              disabled={savingPlaylist || Boolean(message.savedPlaylistName)}
              onClick={() => void handleSaveAsPlaylist()}
              className="h-7 px-2.5 rounded-full m3-hark-action-btn text-[11.5px] disabled:opacity-70 inline-flex items-center gap-1 cursor-pointer"
            >
              {savingPlaylist ? (
                <Loader2 size={11} className="animate-spin" />
              ) : message.savedPlaylistName ? (
                <Check size={11} className="text-emerald-400" />
              ) : (
                <FolderPlus size={11} />
              )}
              <span>{message.savedPlaylistName ? 'Saved' : 'Save'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-1.5 space-y-0.5">
        {tracks.map((track) => {
          const isCurrent = activeTrack?.canonicalId === track.canonicalId;
          const isSelected = selectedTrackId === track.canonicalId;
          const isSaved = savedIds.has(track.canonicalId);

          return (
            <div
              key={`${message.id}_${track.canonicalId}`}
              onClick={() => onInspectTrack(track)}
              onDoubleClick={() => {
                playTrack(track, undefined, tracks);
                onInspectTrack(track);
              }}
              className={`group h-[50px] px-2.5 rounded-xl flex items-center gap-3 cursor-pointer transition-colors ${
                isSelected && !isCurrent
                  ? 'm3-row-selected'
                  : 'hover:bg-[var(--sidebar-row-hover)]'
              }`}
            >
              <div className="relative w-9 h-9 shrink-0">
                <CoverArt
                  src={track.coverUrl}
                  alt={track.title}
                  className="w-9 h-9 rounded-md"
                  iconSize={15}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isCurrent) {
                      togglePlay();
                    } else {
                      playTrack(track, undefined, tracks);
                      onInspectTrack(track);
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
                        size={13}
                        fill="currentColor"
                        className="hidden group-hover:block"
                      />
                    </>
                  ) : (
                    <Play size={13} fill="currentColor" className="ml-0.5" />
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
                  {track.album ? ` · ${track.album}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono text-[11px] text-[var(--muted-foreground)] mr-1">
                  {formatDuration(track.durationMs)}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playNextTrack(track);
                  }}
                  title="下一首播放"
                  className="p-1.5 rounded-md opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-opacity"
                >
                  <ListEnd size={13} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSave(track);
                  }}
                  title={isSaved ? '取消收藏' : '收藏'}
                  className={`p-1.5 rounded-md cursor-pointer transition-opacity ${
                    isSaved
                      ? 'opacity-100 text-[var(--primary)]'
                      : 'opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                  }`}
                >
                  <Heart size={13} fill={isSaved ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SearchWorkspace({
  theme: _theme = 'dark',
  compactMode = false,
  onSelectTopMode,
  sidebarOpen,
  onToggleSidebar,
  sessionMode,
  onSessionModeChange,
  onNewSession: _onNewSession,
  query,
  onQueryChange,
  onSearch,
  loading,
  loadingMore,
  pendingProviders = [],
  onLoadMore,
  onRetryProvider,
  onRefreshSearch,
  recentSessions = [],
  onDeleteRecentSession,
  focusSearchTrigger = 0,
  onOpenRecommend: _onOpenRecommend,
  error,
  result,
  providers,
  sourceSelection,
  onSourceSelectionChange,
  enrichMode,
  onEnrichModeChange,
  onOpenSettings,
  onOpenAiSettings,
  onOpenPalette,
  aiConfig,
  chatMessages,
  chatLoading,
  chatError,
  chatThinkingLevel: _chatThinkingLevel,
  onChatThinkingLevelChange: _onChatThinkingLevelChange,
  includeNowPlayingContext,
  onToggleIncludeNowPlayingContext,
  onSendChat,
  onAbortChat,
  onRetryLastChat,
  onSaveChatPlaylist,
  onAskAiAboutQuery,
  recentTracks = [],
  onOpenNowPlaying,
  selectedTrackId,
  onInspectTrack,
  inspectorOpen,
  onToggleInspector,
  savedIds,
  onToggleSave,
  playlists,
  onAddToPlaylist,
}: {
  theme?: 'dark' | 'light';
  compactMode?: boolean;
  onSelectTopMode?: (mode: TopCapsuleMode) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  sessionMode: 'search' | 'chat';
  onSessionModeChange: (mode: 'search' | 'chat') => void;
  onNewSession: () => void;
  query: string;
  onQueryChange: (q: string) => void;
  onSearch: (q: string) => void;
  loading: boolean;
  loadingMore: boolean;
  pendingProviders?: ProviderId[];
  onLoadMore: () => void;
  onRetryProvider?: (providerId: ProviderId) => void;
  onRefreshSearch?: () => void;
  recentSessions?: SearchSession[];
  onDeleteRecentSession?: (id: string) => void;
  focusSearchTrigger?: number;
  onOpenRecommend?: () => void;
  error: string | null;
  result: UnifiedSearchResponse | null;
  providers: ProviderPublicState[];
  sourceSelection: SourceSelection;
  onSourceSelectionChange: (next: SourceSelection) => void;
  enrichMode: 'all' | 'source-only';
  onEnrichModeChange: (next: 'all' | 'source-only') => void;
  onOpenSettings: () => void;
  onOpenAiSettings: () => void;
  onOpenPalette: () => void;
  aiConfig: AiChatConfigPublic | null;
  chatMessages: ChatMessageRecord[];
  chatLoading: boolean;
  chatError: string | null;
  chatThinkingLevel: GeminiThinkingLevel;
  onChatThinkingLevelChange: (lvl: GeminiThinkingLevel) => void;
  includeNowPlayingContext: boolean;
  onToggleIncludeNowPlayingContext: () => void;
  onSendChat: (text: string) => void;
  onAbortChat: () => void;
  onRetryLastChat?: () => void;
  onSaveChatPlaylist: (
    messageId: string,
    name: string,
    tracks: CanonicalTrack[],
  ) => Promise<void>;
  onAskAiAboutQuery: (prompt: string) => void;
  recentTracks?: CanonicalTrack[];
  onOpenNowPlaying?: () => void;
  selectedTrackId?: string;
  onInspectTrack: (track: CanonicalTrack) => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  savedIds: Set<string>;
  onToggleSave: (track: CanonicalTrack) => void;
  playlists: Playlist[];
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
}) {
  const {
    activeTrack,
    activeVariant,
    isPlaying,
    playTrack,
    togglePlay,
    playNextTrack,
    enqueueTrack,
  } = usePlayer();
  const [viewMode, setViewMode] = useState<'canonical' | 'flat'>('canonical');
  const [chatInput, setChatInput] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [handoffStepIdx, setHandoffStepIdx] = useState(0);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Search UX state (Structured Pro Lookup)
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchEmptyRef = useRef<HTMLDivElement | null>(null);
  const searchScrollRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const lastSynthesizedQueryRef = useRef<string>(query);
  const [proFields, setProFields] = useState<ProSearchFields>(() => ({
    ...EMPTY_PRO_SEARCH_FIELDS,
    title: query,
  }));

  // Keep structured fields synced when an external search runs (e.g. sidebar history / ⌘K)
  useEffect(() => {
    if (query === lastSynthesizedQueryRef.current) return;
    lastSynthesizedQueryRef.current = query;
    setProFields({
      ...EMPTY_PRO_SEARCH_FIELDS,
      title: query,
    });
  }, [query]);

  const handleProFieldsChange = (next: ProSearchFields) => {
    setProFields(next);
    const synthesized = buildStructuredSearchQuery(next);
    lastSynthesizedQueryRef.current = synthesized;
    onQueryChange(synthesized);
  };

  const handleProSubmit = (overrideFields?: ProSearchFields) => {
    const active = overrideFields ?? proFields;
    const synthesized = buildStructuredSearchQuery(active);
    if (!synthesized) return;
    lastSynthesizedQueryRef.current = synthesized;
    onQueryChange(synthesized);
    onSearch(synthesized);
  };

  const handleProReset = () => {
    setProFields(EMPTY_PRO_SEARCH_FIELDS);
    lastSynthesizedQueryRef.current = '';
    onQueryChange('');
    searchInputRef.current?.focus();
  };

  const [activeEntityTab, setActiveEntityTab] =
    useState<SearchEntityType>('track');
  const [activeProviderFilter, setActiveProviderFilter] =
    useState<ProviderId | null>(null);
  const [onlyPlayable, setOnlyPlayable] = useState(false);
  const [hideCoversAndInst, setHideCoversAndInst] = useState(false);
  const [sortBy, setSortBy] = useState<'relevance' | 'sources' | 'duration'>(
    'relevance',
  );
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const [queuedBatch, setQueuedBatch] = useState(false);

  // Entity tabs & drilldown state
  const [entityResults, setEntityResults] = useState<
    Partial<Record<Exclude<SearchEntityType, 'track'>, SearchEntityResponse>>
  >({});
  const [entityLoading, setEntityLoading] = useState(false);
  const [entityError, setEntityError] = useState<string | null>(null);
  const [entityDetail, setEntityDetail] =
    useState<SearchEntityTracksResponse | null>(null);
  const [entityDetailLoading, setEntityDetailLoading] = useState(false);
  const [entityDetailSaving, setEntityDetailSaving] = useState(false);
  const [entityDetailSaved, setEntityDetailSaved] = useState(false);

  useEffect(() => {
    if (focusSearchTrigger > 0 && sessionMode === 'search') {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 20);
      return () => window.clearTimeout(timer);
    }
  }, [focusSearchTrigger, sessionMode]);

  const sourceSelectionKey = `${sourceSelection.mode}:${sourceSelection.providers.join(',')}`;

  // Reset per-query filters & entity tabs when search query changes
  useEffect(() => {
    setActiveProviderFilter(null);
    setFocusedIdx(-1);
    setActiveEntityTab('track');
    setEntityResults({});
    setEntityError(null);
    setEntityDetail(null);
    setEntityDetailSaved(false);
  }, [result?.query]);

  // Clear cached entity tabs when source selection changes without resetting active tab
  useEffect(() => {
    setEntityResults({});
    setEntityError(null);
    setEntityDetail(null);
    setEntityDetailSaved(false);
  }, [sourceSelectionKey]);

  // Lazily fetch entity results (artists / albums / playlists) when switching tabs
  useEffect(() => {
    if (
      sessionMode !== 'search' ||
      activeEntityTab === 'track' ||
      !result?.query ||
      detectMusicUrl(result.query)
    ) {
      return;
    }
    if (entityResults[activeEntityTab]) return;

    const controller = new AbortController();
    setEntityLoading(true);
    setEntityError(null);
    const targetProviders =
      sourceSelection.mode === 'single'
        ? sourceSelection.providers
        : sourceSelection.providers.length > 0
          ? sourceSelection.providers
          : undefined;

    void api
      .searchEntities(
        result.query,
        activeEntityTab,
        targetProviders,
        false,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setEntityResults((prev) => ({ ...prev, [activeEntityTab]: res }));
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setEntityError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setEntityLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    sessionMode,
    activeEntityTab,
    result?.query,
    sourceSelection.mode,
    sourceSelection.providers,
    entityResults,
  ]);

  useEffect(() => {
    if (!chatLoading) {
      setHandoffStepIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setHandoffStepIdx((idx) => (idx + 1) % HANDOFF_STEPS.length);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [chatLoading]);

  useEffect(() => {
    if (sessionMode !== 'chat' || !chatScrollRef.current) return;
    chatScrollRef.current.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [sessionMode, chatMessages.length, chatLoading]);

  const isMultiSource =
    sourceSelection.mode === 'multi' && sourceSelection.providers.length > 1;

  const activePreset = useMemo(
    () => detectActivePreset(sourceSelection, providers),
    [sourceSelection, providers],
  );

  const visibleTracks = useMemo(() => {
    if (!result) return [];
    let list = result.tracks;
    if (activeProviderFilter) {
      list = list.filter((t) =>
        t.sources.some((s) => s.provider === activeProviderFilter),
      );
    }
    if (onlyPlayable) {
      list = list.filter((t) =>
        t.sources.some(
          (s) =>
            s.playbackKind === 'local' ||
            s.playbackKind === 'direct' ||
            s.playbackKind === 'musickit' ||
            s.playbackKind === 'youtube',
        ),
      );
    }
    if (hideCoversAndInst) {
      list = list.filter(
        (t) => t.versionTag !== 'cover' && t.versionTag !== 'instrumental',
      );
    }
    if (proFields.version === 'original') {
      list = list.filter((t) => !t.versionTag);
    } else if (proFields.version !== 'all') {
      list = list.filter((t) => t.versionTag === proFields.version);
    }

    const artistNeedle = normalizeTrackText(proFields.artist);
    const albumNeedle = normalizeTrackText(proFields.album);

    const matchesArtist = (t: CanonicalTrack) =>
      !artistNeedle ||
      t.artists.some((a) => normalizeTrackText(a).includes(artistNeedle)) ||
      normalizeTrackText(t.title).includes(artistNeedle);

    const matchesAlbum = (t: CanonicalTrack) =>
      !albumNeedle ||
      (t.album ? normalizeTrackText(t.album).includes(albumNeedle) : false);

    if (proFields.strictMatch && (artistNeedle || albumNeedle)) {
      list = list.filter((t) => matchesArtist(t) && matchesAlbum(t));
    }

    if (sortBy === 'sources') {
      return [...list].sort((a, b) => b.sources.length - a.sources.length);
    }
    if (sortBy === 'duration') {
      return [...list].sort(
        (a, b) => (a.durationMs ?? Infinity) - (b.durationMs ?? Infinity),
      );
    }

    // Precision relevance boost for structured Artist / Album fields
    if (artistNeedle || albumNeedle) {
      const score = (t: CanonicalTrack) =>
        (artistNeedle && matchesArtist(t) ? 2 : 0) +
        (albumNeedle && matchesAlbum(t) ? 1 : 0);
      return [...list].sort((a, b) => score(b) - score(a));
    }
    return list;
  }, [
    result,
    activeProviderFilter,
    onlyPlayable,
    hideCoversAndInst,
    sortBy,
    proFields.version,
    proFields.artist,
    proFields.album,
    proFields.strictMatch,
  ]);

  const showTopMatch =
    activeEntityTab === 'track' &&
    viewMode === 'canonical' &&
    sortBy === 'relevance' &&
    !activeProviderFilter &&
    visibleTracks.length > 0 &&
    Boolean(result?.topMatchId) &&
    visibleTracks[0]?.canonicalId === result?.topMatchId;

  const topMatchTrack = showTopMatch ? visibleTracks[0] : null;
  const tableTracks = showTopMatch ? visibleTracks.slice(1) : visibleTracks;

  const canonicalRows: TrackTableRow[] = useMemo(() => {
    return tableTracks.map((track) => ({
      key: track.canonicalId,
      track,
      preferredProvider: activeProviderFilter ?? undefined,
    }));
  }, [tableTracks, activeProviderFilter]);

  const flatRows: Array<{ track: CanonicalTrack; variant: SourceVariant }> =
    useMemo(() => {
      const out: Array<{ track: CanonicalTrack; variant: SourceVariant }> = [];
      for (const track of visibleTracks) {
        for (const variant of track.sources) {
          if (activeProviderFilter && variant.provider !== activeProviderFilter) {
            continue;
          }
          out.push({ track, variant });
        }
      }
      return out;
    }, [visibleTracks, activeProviderFilter]);

  // Infinite scroll trigger when scrolling near bottom of track results
  useEffect(() => {
    if (
      sessionMode !== 'search' ||
      activeEntityTab !== 'track' ||
      !result?.hasMore ||
      loading ||
      loadingMore ||
      activeProviderFilter
    ) {
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    const root = searchScrollRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onLoadMore();
        }
      },
      { root, rootMargin: '120px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    sessionMode,
    activeEntityTab,
    result?.hasMore,
    loading,
    loadingMore,
    activeProviderFilter,
    onLoadMore,
  ]);

  // Keyboard navigation in Search results (↑ / ↓ / Enter / Shift+Enter / I)
  useEffect(() => {
    if (
      sessionMode !== 'search' ||
      activeEntityTab !== 'track' ||
      entityDetail !== null ||
      visibleTracks.length === 0
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIdx((idx) => Math.min(visibleTracks.length - 1, idx + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIdx((idx) => Math.max(0, idx - 1));
      } else if (e.key === 'Enter' && focusedIdx >= 0) {
        const track = visibleTracks[focusedIdx];
        if (!track) return;
        e.preventDefault();
        if (e.shiftKey) {
          playNextTrack(track);
        } else {
          playTrack(
            track,
            activeProviderFilter ?? undefined,
            visibleTracks,
          );
          onInspectTrack(track);
        }
      } else if (e.key.toLowerCase() === 'i' && focusedIdx >= 0) {
        const track = visibleTracks[focusedIdx];
        if (!track) return;
        e.preventDefault();
        if (inspectorOpen && selectedTrackId === track.canonicalId) {
          onToggleInspector();
        } else {
          onInspectTrack(track);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    sessionMode,
    activeEntityTab,
    entityDetail,
    visibleTracks,
    focusedIdx,
    activeProviderFilter,
    inspectorOpen,
    selectedTrackId,
    playTrack,
    playNextTrack,
    onInspectTrack,
    onToggleInspector,
  ]);

  const focusedTrackId =
    focusedIdx >= 0 ? visibleTracks[focusedIdx]?.canonicalId : undefined;

  const openEntityDetail = (
    provider: ProviderId,
    type: Exclude<SearchEntityType, 'track'>,
    id: string,
    titleHint: string,
  ) => {
    setEntityDetailLoading(true);
    setEntityDetailSaved(false);
    void api
      .getSearchEntityTracks(provider, type, id, titleHint)
      .then((res) => {
        setEntityDetail(res);
      })
      .finally(() => {
        setEntityDetailLoading(false);
      });
  };

  const focusTrack = activeTrack ?? recentTracks[0] ?? null;
  const focusIsPlaying =
    Boolean(focusTrack) &&
    activeTrack?.canonicalId === focusTrack?.canonicalId &&
    isPlaying;
  const tasteSeedTitles = recentTracks
    .slice(0, 3)
    .map((t) => `《${t.title}》`)
    .join('、');

  const shortModel = formatShortModelLabel(aiConfig?.model);
  const lastMessageId = chatMessages[chatMessages.length - 1]?.id;

  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden bg-transparent">
      {/* Unified Subtle Backdrop (Identical across Chat & Search) */}
      {((sessionMode === 'search' && !result && !loading && !error) ||
        (sessionMode === 'chat' && chatMessages.length === 0 && !chatLoading)) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m3-hark-atmosphere opacity-65"
        />
      )}

      {/* Hark-inspired Centered Topbar Switcher */}
      <header
        style={
          !inspectorOpen
            ? {
                paddingRight:
                  'max(1.5rem, var(--workspace-native-controls-inset))',
              }
            : undefined
        }
        className="relative z-10 h-[var(--workspace-topbar-height)] pl-5 pr-6 lg:pr-8 flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        {/* Left: Wide Collapsed -> Sidebar Orb; Narrow Compact -> Hark Search Orb */}
        <div className="flex items-center min-w-0">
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
          {compactMode && (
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

        {/* Center: Hark Pill Switcher — 2 Options (聊天 | 搜歌) Wide, 3 Options (主页 | 聊天 | 搜歌) Narrow */}
        <HarkTopModeSwitcher
          showHubTab={compactMode}
          activeMode={sessionMode}
          onSelectMode={(mode) => {
            if (onSelectTopMode) {
              onSelectTopMode(mode);
            } else if (mode !== 'hub') {
              onSessionModeChange(mode);
            }
          }}
        />

        {/* Right: Hark Floating "搜索" Pill (Wide Only) + Inspector Orb */}
        <div className="flex items-center justify-end gap-2 shrink-0">
          {sessionMode === 'search' && result && isMultiSource && (
            <button
              type="button"
              onClick={() =>
                setViewMode((v) => (v === 'canonical' ? 'flat' : 'canonical'))
              }
              title={viewMode === 'canonical' ? '聚合视图' : '分源视图'}
              className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer no-drag ${
                viewMode === 'flat'
                  ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                  : 'm3-hark-orb-btn'
              }`}
            >
              {viewMode === 'canonical' ? (
                <Layers size={15.5} strokeWidth={1.85} />
              ) : (
                <List size={15.5} strokeWidth={1.85} />
              )}
            </button>
          )}

          {!compactMode && (
            <button
              type="button"
              onClick={onOpenPalette}
              title="全局搜索与命令 (⌘K)"
              className="h-11 px-5 rounded-full m3-hark-orb-btn text-[15px] font-medium inline-flex items-center justify-center cursor-pointer no-drag"
            >
              搜索
            </button>
          )}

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

      {/* ====================================================================
       * SEARCH MODE ("搜歌") — Pro Multi-Field Structured Music Lookup
       * ==================================================================== */}
      {sessionMode === 'search' && (
        <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Hark Left-Margin Clock (shared with Chat when sidebar collapses on empty Search stage) */}
          <HarkClock
            visible={
              !sidebarOpen && !compactMode && !result && !loading && !error
            }
            scrollContainerRef={searchEmptyRef}
          />

          {!result && !loading && !error && (
            <div
              ref={searchEmptyRef}
              className="relative z-10 flex-1 overflow-y-auto m3-no-scrollbar flex flex-col items-center justify-center py-8"
            >
              <div className="m3-hark-stream-shell space-y-4 m3-stage-enter">
                {/* Quiet Editorial Greeting above the 3 stacked capsules */}
                <div className="px-1.5 pb-0.5">
                  <div className="text-[22px] font-normal tracking-[-0.02em] text-[var(--foreground)]/90 select-none">
                    {getTimeGreeting()}，想找哪首歌
                  </div>
                </div>

                <ProSearchConsole
                  mode="hero"
                  fields={proFields}
                  onFieldsChange={handleProFieldsChange}
                  onSubmit={handleProSubmit}
                  onReset={handleProReset}
                  loading={loading}
                  selection={sourceSelection}
                  onSelectionChange={onSourceSelectionChange}
                  enrichMode={enrichMode}
                  onEnrichModeChange={onEnrichModeChange}
                  providers={providers}
                  onOpenSettings={onOpenSettings}
                  titleInputRef={searchInputRef}
                  recentSessions={recentSessions}
                  onDeleteRecentSession={onDeleteRecentSession}
                  onPlayLocalTrack={(track) => {
                    playTrack(track);
                    onInspectTrack(track);
                  }}
                />

                {/* Subtle Natural Language AI Handoff (only appears when typing a full sentence) */}
                {looksLikeNaturalLanguageQuery(proFields.title) && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => onAskAiAboutQuery(proFields.title.trim())}
                      className="h-8 px-4 rounded-full m3-hark-action-btn text-[12.5px] text-[var(--foreground)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles size={12} />
                      <span>转用 AI 聊天语义找歌 →</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {(result || loading || error) && (
            <div className="relative flex-1 min-h-0 flex flex-col">
              {/* Top-Docked Pro Structured Search Bar (No bottom overlap!) */}
              <div className="relative z-20 px-6 lg:px-8 pt-1 pb-2.5 shrink-0">
                <div className="max-w-[var(--workspace-content-max-width)] mx-auto">
                  <ProSearchConsole
                    mode="docked"
                    fields={proFields}
                    onFieldsChange={handleProFieldsChange}
                    onSubmit={handleProSubmit}
                    onReset={handleProReset}
                    loading={loading}
                    selection={sourceSelection}
                    onSelectionChange={onSourceSelectionChange}
                    enrichMode={enrichMode}
                    onEnrichModeChange={onEnrichModeChange}
                    providers={providers}
                    onOpenSettings={onOpenSettings}
                    titleInputRef={searchInputRef}
                    recentSessions={recentSessions}
                    onPlayLocalTrack={(track) => {
                      playTrack(track);
                      onInspectTrack(track);
                    }}
                  />
                </div>
              </div>

              <div
                ref={searchScrollRef}
                className="flex-1 overflow-y-auto px-6 lg:px-8 pt-1 pb-10"
              >
                <div className="max-w-[var(--workspace-content-max-width)] mx-auto space-y-3">
                  {error && (
                    <div className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
                      {error}
                    </div>
                  )}

                  {/* Header: Query + Dimension Tabs + Actions */}
                  {result && (
                    <div className="pb-2.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border)]/60">
                      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                        {result.resolvedUrl ? (
                          <span className="h-5 px-2 rounded-full bg-[var(--accent)] border border-[var(--border)] text-[11px] font-mono text-[var(--foreground)] inline-flex items-center gap-1 shrink-0">
                            <Link2 size={10} className="text-[var(--primary)]" />
                            <span>链接直达</span>
                          </span>
                        ) : null}

                        <span className="text-sm font-medium text-[var(--foreground)] truncate max-w-[260px]">
                          {result.tracks[0]?.title && result.resolvedUrl
                            ? result.tracks[0].title
                            : result.query}
                        </span>

                        {activeEntityTab === 'track' && (
                          <span className="text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
                            {visibleTracks.length} 首
                            {result.fromCache ? ' · 缓存' : ''}
                          </span>
                        )}

                        {!result.resolvedUrl && (
                          <div className="inline-flex items-center rounded-full p-0.5 m3-segmented ml-1">
                            {(
                              [
                                { id: 'track', label: '单曲' },
                                { id: 'artist', label: '歌手' },
                                { id: 'album', label: '专辑' },
                                { id: 'playlist', label: '歌单' },
                              ] as const
                            ).map((tab) => (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => {
                                  setActiveEntityTab(tab.id);
                                  setEntityDetail(null);
                                }}
                                className={`h-6 px-2.5 rounded-full text-[11px] cursor-pointer transition-colors ${
                                  activeEntityTab === tab.id
                                    ? 'bg-[var(--card)] text-[var(--foreground)] font-medium shadow-2xs'
                                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                                }`}
                              >
                                {tab.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {activeEntityTab === 'track' &&
                          visibleTracks.length > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  playTrack(
                                    visibleTracks[0],
                                    activeProviderFilter ?? undefined,
                                    visibleTracks,
                                  );
                                  onInspectTrack(visibleTracks[0]);
                                }}
                                className="h-7 px-2.5 rounded-full bg-[var(--foreground)] text-[var(--background)] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-90 transition-opacity"
                              >
                                <Play
                                  size={10}
                                  fill="currentColor"
                                  className="ml-0.5"
                                />
                                <span>全部播放</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  for (const t of visibleTracks) {
                                    enqueueTrack(t);
                                  }
                                  setQueuedBatch(true);
                                  window.setTimeout(
                                    () => setQueuedBatch(false),
                                    2000,
                                  );
                                }}
                                className="h-7 px-2.5 rounded-full border border-[var(--border)] bg-[var(--card)]/75 hover:bg-[var(--accent)] text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                {queuedBatch ? (
                                  <Check size={11} className="text-emerald-400" />
                                ) : (
                                  <ListPlus size={11} />
                                )}
                                <span>{queuedBatch ? '已入队' : '入队'}</span>
                              </button>
                            </>
                          )}

                        {onRefreshSearch && !result.resolvedUrl && (
                          <button
                            type="button"
                            onClick={onRefreshSearch}
                            disabled={loading}
                            title="刷新"
                            className="h-7 w-7 rounded-full border border-[var(--border)] bg-[var(--card)]/75 hover:bg-[var(--accent)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40"
                          >
                            <RefreshCw
                              size={11}
                              className={loading ? 'animate-spin' : ''}
                            />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            onAskAiAboutQuery(
                              `我刚搜了「${result.query}」，根据这个感觉帮我推荐几首风格相近或延展的好歌`,
                            )
                          }
                          className="h-7 px-2.5 rounded-full border border-[var(--border)] bg-[var(--card)]/75 hover:bg-[var(--accent)] text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Sparkles size={11} className="text-[var(--primary)]" />
                          <span>找相似</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Provider Status Strip (Pending + Completed + Retry Failed) */}
                  {(pendingProviders.length > 0 ||
                    (result &&
                      Object.keys(result.providerStatus).length > 0)) &&
                    activeEntityTab === 'track' && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {Object.entries(result?.providerStatus ?? {}).map(
                          ([pidRaw, st]) => {
                            const pid = pidRaw as ProviderId;
                            const meta = PROVIDER_UI_META[pid];
                            const isFiltered = activeProviderFilter === pid;
                            if (!st.ok) {
                              return (
                                <button
                                  key={pid}
                                  type="button"
                                  disabled={!onRetryProvider}
                                  onClick={() => onRetryProvider?.(pid)}
                                  title={st.error || '点击重试该音源'}
                                  className="h-6 px-2 rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/15 inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <span>{meta?.short ?? pid}</span>
                                  <span>失败</span>
                                  <RotateCcw size={10} />
                                </button>
                              );
                            }
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() =>
                                  setActiveProviderFilter((cur) =>
                                    cur === pid ? null : pid,
                                  )
                                }
                                title="点击按该音源筛选"
                                className={`h-6 px-2 rounded-full border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                  isFiltered
                                    ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                    : 'border-[var(--border)] bg-[var(--card)]/60 text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                                }`}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{
                                    backgroundColor: meta?.color ?? '#a3a3a3',
                                  }}
                                />
                                <span>{meta?.short ?? pid}</span>
                                <span className="font-mono text-[10px]">
                                  {st.count}
                                </span>
                                <span className="font-mono text-[10px] opacity-60">
                                  {st.ms}ms
                                </span>
                              </button>
                            );
                          },
                        )}

                        {pendingProviders
                          .filter(
                            (pid) => !(result?.providerStatus ?? {})[pid],
                          )
                          .map((pid) => {
                            const meta = PROVIDER_UI_META[pid];
                            return (
                              <span
                                key={`pending_${pid}`}
                                className="h-6 px-2 rounded-full border border-[var(--border)] bg-[var(--card)]/40 text-[var(--muted-foreground)] inline-flex items-center gap-1.5"
                              >
                                <Loader2 size={10} className="animate-spin" />
                                <span>{meta?.short ?? pid}</span>
                              </span>
                            );
                          })}
                      </div>
                    )}

                  {/* Quick Filters & Sort Row */}
                  {activeEntityTab === 'track' &&
                    result &&
                    result.tracks.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setOnlyPlayable((v) => !v)}
                            className={`h-6 px-2.5 rounded-full border cursor-pointer transition-colors ${
                              onlyPlayable
                                ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                : 'border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            仅可直播
                          </button>

                          <button
                            type="button"
                            onClick={() => setHideCoversAndInst((v) => !v)}
                            className={`h-6 px-2.5 rounded-full border cursor-pointer transition-colors ${
                              hideCoversAndInst
                                ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] font-medium'
                                : 'border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            隐藏翻唱/伴奏
                          </button>

                          {(activeProviderFilter ||
                            onlyPlayable ||
                            hideCoversAndInst) && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveProviderFilter(null);
                                setOnlyPlayable(false);
                                setHideCoversAndInst(false);
                              }}
                              className="h-6 px-2 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
                            >
                              清除筛选
                            </button>
                          )}
                        </div>

                        <div className="inline-flex items-center rounded-full p-0.5 m3-segmented">
                          {(
                            [
                              { id: 'relevance', label: '综合' },
                              { id: 'sources', label: '多源' },
                              { id: 'duration', label: '时长' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSortBy(opt.id)}
                              className={`px-2 py-0.5 rounded-full text-[10.5px] cursor-pointer transition-colors ${
                                sortBy === opt.id
                                  ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Natural-Language Query Hint Strip */}
                  {result && looksLikeNaturalLanguageQuery(result.query) && (
                    <div className="px-3.5 py-2 rounded-xl m3-hark-panel flex items-center justify-between gap-3 text-xs">
                      <span className="text-[var(--muted-foreground)] truncate">
                        这看起来像在按氛围/场景找歌
                      </span>
                      <button
                        type="button"
                        onClick={() => onAskAiAboutQuery(result.query)}
                        className="h-6 px-2.5 rounded-full m3-hark-action-btn text-[11px] font-medium shrink-0 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles size={10} className="text-[var(--primary)]" />
                        <span>转用 AI Chat →</span>
                      </button>
                    </div>
                  )}

                  {/* Initial Skeleton Loading */}
                  {loading && (!result || result.tracks.length === 0) && (
                    <div className="space-y-1.5 pt-1">
                      {Array.from({ length: 8 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-[54px] px-3 rounded-lg flex items-center gap-3.5"
                        >
                          <div className="w-10 h-10 rounded-md m3-skeleton shrink-0" />
                          <div className="flex-1 min-w-0 space-y-2">
                            <div
                              className="h-3.5 rounded m3-skeleton"
                              style={{ width: `${38 + (idx % 4) * 11}%` }}
                            />
                            <div
                              className="h-2.5 rounded m3-skeleton"
                              style={{ width: `${22 + (idx % 3) * 9}%` }}
                            />
                          </div>
                          <div className="w-10 h-3 rounded m3-skeleton shrink-0" />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* ========================================================
                   * TAB: 单曲 (TRACKS)
                   * ======================================================== */}
                  {activeEntityTab === 'track' && result && (
                    <>
                      {visibleTracks.length === 0 && !loading && (
                        <div className="py-16 text-center space-y-3">
                          <div className="text-xs text-[var(--muted-foreground)]">
                            {result.tracks.length > 0
                              ? '当前筛选条件下无匹配曲目'
                              : '无结果'}
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {result.tracks.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveProviderFilter(null);
                                  setOnlyPlayable(false);
                                  setHideCoversAndInst(false);
                                }}
                                className="h-7 px-3 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                              >
                                重置筛选
                              </button>
                            ) : (
                              <>
                                {activePreset !== 'all' &&
                                  (() => {
                                    const allPreset = buildSourcePreset(
                                      'all',
                                      providers,
                                    );
                                    return allPreset ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onSourceSelectionChange(allPreset)
                                        }
                                        className="h-7 px-3 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                                      >
                                        切换全源重试
                                      </button>
                                    ) : null;
                                  })()}
                                <button
                                  type="button"
                                  onClick={() => onAskAiAboutQuery(result.query)}
                                  className="h-7 px-3 rounded-full m3-hark-action-btn text-xs inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Sparkles
                                    size={11}
                                    className="text-[var(--primary)]"
                                  />
                                  <span>转用 AI Chat 语义找歌 →</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Top Match Hero Card */}
                      {topMatchTrack && (
                        <div
                          onClick={() => onInspectTrack(topMatchTrack)}
                          onDoubleClick={() => {
                            playTrack(topMatchTrack, undefined, visibleTracks);
                            onInspectTrack(topMatchTrack);
                          }}
                          className={`group relative rounded-2xl m3-hark-panel p-3.5 overflow-hidden cursor-pointer ${
                            focusedIdx === 0
                              ? 'ring-1 ring-[var(--primary)]/55'
                              : ''
                          }`}
                        >
                          {proxyImageUrl(topMatchTrack.coverUrl) && (
                            <img
                              src={proxyImageUrl(topMatchTrack.coverUrl)}
                              alt=""
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-[0.14]"
                            />
                          )}

                          <div className="relative z-10 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3.5">
                            <div className="flex items-center gap-3.5 min-w-0 flex-1">
                              <div className="relative w-16 h-16 shrink-0">
                                <CoverArt
                                  src={topMatchTrack.coverUrl}
                                  alt={topMatchTrack.title}
                                  className="w-16 h-16 rounded-xl shadow-sm"
                                  iconSize={22}
                                />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (
                                      activeTrack?.canonicalId ===
                                      topMatchTrack.canonicalId
                                    ) {
                                      togglePlay();
                                    } else {
                                      playTrack(
                                        topMatchTrack,
                                        undefined,
                                        visibleTracks,
                                      );
                                      onInspectTrack(topMatchTrack);
                                    }
                                  }}
                                  className={`absolute inset-0 rounded-xl flex items-center justify-center text-white transition-opacity cursor-pointer ${
                                    activeTrack?.canonicalId ===
                                      topMatchTrack.canonicalId && isPlaying
                                      ? 'opacity-100 bg-black/45 group-hover:bg-black/55'
                                      : 'opacity-0 group-hover:opacity-100 bg-black/55'
                                  }`}
                                >
                                  {activeTrack?.canonicalId ===
                                    topMatchTrack.canonicalId && isPlaying ? (
                                    <Pause size={18} fill="currentColor" />
                                  ) : (
                                    <Play
                                      size={18}
                                      fill="currentColor"
                                      className="ml-0.5"
                                    />
                                  )}
                                </button>
                              </div>

                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--primary)]">
                                    Top Match
                                  </span>
                                  {topMatchTrack.versionTag && (
                                    <span className="px-1.5 py-[1px] rounded bg-[var(--accent)] border border-[var(--border)] text-[9.5px] font-mono text-[var(--muted-foreground)]">
                                      {VERSION_LABELS[topMatchTrack.versionTag]}
                                    </span>
                                  )}
                                </div>

                                <div className="text-[15px] font-semibold text-[var(--foreground)] truncate leading-snug">
                                  <HighlightText
                                    text={topMatchTrack.title}
                                    query={result.query}
                                  />
                                </div>

                                <div className="text-xs text-[var(--muted-foreground)] truncate">
                                  <HighlightText
                                    text={topMatchTrack.artists.join(' / ')}
                                    query={result.query}
                                  />
                                  {topMatchTrack.album
                                    ? ` · ${topMatchTrack.album}`
                                    : ''}
                                  {topMatchTrack.durationMs
                                    ? ` · ${formatDuration(topMatchTrack.durationMs)}`
                                    : ''}
                                </div>

                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {topMatchTrack.sources.slice(0, 4).map((s) => (
                                    <ProviderBadge
                                      key={`${s.provider}_${s.providerTrackId}`}
                                      provider={s.provider}
                                      compact
                                    />
                                  ))}
                                  {topMatchTrack.sources.length > 4 && (
                                    <span className="text-[10px] font-mono text-[var(--muted-foreground)] px-1">
                                      +{topMatchTrack.sources.length - 4}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (
                                    activeTrack?.canonicalId ===
                                    topMatchTrack.canonicalId
                                  ) {
                                    togglePlay();
                                  } else {
                                    playTrack(
                                      topMatchTrack,
                                      undefined,
                                      visibleTracks,
                                    );
                                    onInspectTrack(topMatchTrack);
                                  }
                                }}
                                className="h-8 px-3 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 transition-opacity"
                              >
                                {activeTrack?.canonicalId ===
                                  topMatchTrack.canonicalId && isPlaying ? (
                                  <>
                                    <Pause size={11} fill="currentColor" />
                                    <span>暂停</span>
                                  </>
                                ) : (
                                  <>
                                    <Play
                                      size={11}
                                      fill="currentColor"
                                      className="ml-0.5"
                                    />
                                    <span>播放</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playNextTrack(topMatchTrack);
                                }}
                                title="下一首播放"
                                className="h-8 w-8 rounded-full m3-hark-action-btn flex items-center justify-center cursor-pointer"
                              >
                                <ListEnd size={13} />
                              </button>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleSave(topMatchTrack);
                                }}
                                title={
                                  savedIds.has(topMatchTrack.canonicalId)
                                    ? '取消收藏'
                                    : '收藏'
                                }
                                className={`h-8 w-8 rounded-full m3-hark-action-btn flex items-center justify-center cursor-pointer ${
                                  savedIds.has(topMatchTrack.canonicalId)
                                    ? 'text-[var(--primary)]'
                                    : ''
                                }`}
                              >
                                <Heart
                                  size={13}
                                  fill={
                                    savedIds.has(topMatchTrack.canonicalId)
                                      ? 'currentColor'
                                      : 'none'
                                  }
                                />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {(viewMode === 'canonical' || !isMultiSource) &&
                        tableTracks.length > 0 && (
                          <div className="m3-hark-panel rounded-[24px] p-2">
                            <TrackTable
                              rows={canonicalRows}
                              selectedTrackId={selectedTrackId}
                              focusedTrackId={focusedTrackId}
                              highlightQuery={result.query}
                              savedIds={savedIds}
                              playlists={playlists}
                              onInspectTrack={onInspectTrack}
                              onToggleSave={onToggleSave}
                              onAddToPlaylist={onAddToPlaylist}
                              queueTracks={visibleTracks}
                            />
                          </div>
                        )}

                      {viewMode === 'flat' &&
                        isMultiSource &&
                        flatRows.length > 0 && (
                          <div className="m3-hark-panel rounded-[24px] p-2 space-y-0.5">
                            {flatRows.map(({ track, variant }) => {
                              const isCur =
                                activeTrack?.canonicalId === track.canonicalId &&
                                activeVariant?.provider === variant.provider &&
                                activeVariant?.providerTrackId ===
                                  variant.providerTrackId;

                              return (
                                <div
                                  key={`${variant.provider}_${variant.providerTrackId}`}
                                  onClick={() => onInspectTrack(track)}
                                  onDoubleClick={() => {
                                    playTrack(
                                      track,
                                      variant.provider,
                                      visibleTracks,
                                    );
                                    onInspectTrack(track);
                                  }}
                                  className={`group h-[54px] px-3 rounded-lg flex items-center gap-3.5 cursor-pointer transition-colors ${
                                    selectedTrackId === track.canonicalId &&
                                    !isCur
                                      ? 'm3-row-selected'
                                      : 'hover:bg-[var(--sidebar-row-hover)]'
                                  }`}
                                >
                                  <div className="relative w-10 h-10 shrink-0">
                                    <CoverArt
                                      src={variant.coverUrl || track.coverUrl}
                                      alt={variant.title}
                                      className="w-10 h-10 rounded-md"
                                      iconSize={16}
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isCur) {
                                          togglePlay();
                                        } else {
                                          playTrack(
                                            track,
                                            variant.provider,
                                            visibleTracks,
                                          );
                                          onInspectTrack(track);
                                        }
                                      }}
                                      className={`absolute inset-0 rounded-md flex items-center justify-center text-white transition-opacity cursor-pointer ${
                                        isCur && isPlaying
                                          ? 'opacity-100 bg-black/45 group-hover:bg-black/55'
                                          : 'opacity-0 group-hover:opacity-100 bg-black/55'
                                      }`}
                                    >
                                      {isCur && isPlaying ? (
                                        <>
                                          <span
                                            className="m3-eq group-hover:hidden"
                                            aria-hidden="true"
                                          >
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
                                        <Play
                                          size={14}
                                          fill="currentColor"
                                          className="ml-0.5"
                                        />
                                      )}
                                    </button>
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <div
                                        className={`text-[13.5px] font-medium truncate leading-snug ${
                                          isCur
                                            ? 'text-[var(--primary)]'
                                            : 'text-[var(--foreground)]'
                                        }`}
                                      >
                                        <HighlightText
                                          text={variant.title}
                                          query={result.query}
                                        />
                                      </div>
                                      {variant.versionTag && (
                                        <span className="shrink-0 px-1.5 py-[1px] rounded bg-[var(--accent)] border border-[var(--border)] text-[9.5px] font-mono text-[var(--muted-foreground)] leading-tight">
                                          {VERSION_LABELS[variant.versionTag]}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[12px] text-[var(--muted-foreground)] truncate leading-snug mt-0.5">
                                      <HighlightText
                                        text={variant.artists.join(' / ')}
                                        query={result.query}
                                      />
                                      {variant.album ? ` · ${variant.album}` : ''}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-3 shrink-0">
                                    <ProviderBadge
                                      provider={variant.provider}
                                      compact
                                    />
                                    <span className="w-11 text-right font-mono text-[11.5px] text-[var(--muted-foreground)]">
                                      {formatDuration(variant.durationMs)}
                                    </span>
                                    {variant.externalUrl && (
                                      <a
                                        href={variant.externalUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        className="p-1.5 rounded-md opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-opacity"
                                      >
                                        <ExternalLink size={12} />
                                      </a>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                      {/* Infinite Scroll Sentinel + Manual Fallback */}
                      {result.tracks.length > 0 && result.hasMore && (
                        <>
                          <div ref={loadMoreSentinelRef} className="h-2" />
                          <div className="pt-2 pb-2 flex items-center justify-end">
                            <button
                              type="button"
                              onClick={onLoadMore}
                              disabled={loadingMore || loading}
                              className="h-7 px-3 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-xs text-[var(--foreground)] disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {loadingMore && (
                                <Loader2 size={11} className="animate-spin" />
                              )}
                              <span>
                                {loadingMore ? '加载中...' : '加载更多'}
                              </span>
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {/* ========================================================
                   * TABS: 歌手 / 专辑 / 歌单 (ENTITIES & DRILLDOWN)
                   * ======================================================== */}
                  {activeEntityTab !== 'track' && result && (
                    <div className="space-y-4">
                      {entityDetail ? (
                        <div className="space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setEntityDetail(null)}
                              className="h-7 px-2.5 rounded-full m3-hark-action-btn text-xs inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ArrowLeft size={12} />
                              <span>返回列表</span>
                            </button>
                          </div>

                          <div className="m3-hark-panel rounded-2xl p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
                            <div className="flex items-center gap-4 min-w-0 flex-1">
                              <CoverArt
                                src={entityDetail.coverUrl}
                                alt={entityDetail.title}
                                className={`w-16 h-16 shrink-0 ${
                                  entityDetail.type === 'artist'
                                    ? 'rounded-full'
                                    : 'rounded-xl'
                                }`}
                                iconSize={24}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                                  {PROVIDER_UI_META[entityDetail.provider]?.name ??
                                    entityDetail.provider}
                                </div>
                                <h2 className="text-base font-semibold text-[var(--foreground)] truncate mt-0.5">
                                  {entityDetail.title}
                                </h2>
                                {entityDetail.subtitle && (
                                  <div className="text-xs text-[var(--muted-foreground)] truncate mt-0.5">
                                    {entityDetail.subtitle} ·{' '}
                                    {entityDetail.tracks.length} 首
                                  </div>
                                )}
                              </div>
                            </div>

                            {entityDetail.tracks.length > 0 && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    playTrack(
                                      entityDetail.tracks[0],
                                      undefined,
                                      entityDetail.tracks,
                                    );
                                    onInspectTrack(entityDetail.tracks[0]);
                                  }}
                                  className="h-8 px-3 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Play
                                    size={11}
                                    fill="currentColor"
                                    className="ml-0.5"
                                  />
                                  <span>全部播放</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    entityDetailSaving || entityDetailSaved
                                  }
                                  onClick={() => {
                                    if (entityDetailSaving || entityDetailSaved)
                                      return;
                                    setEntityDetailSaving(true);
                                    void onSaveChatPlaylist(
                                      '__entity__',
                                      entityDetail.title,
                                      entityDetail.tracks,
                                    )
                                      .then(() => setEntityDetailSaved(true))
                                      .finally(() =>
                                        setEntityDetailSaving(false),
                                      );
                                  }}
                                  className="h-8 px-3 rounded-full m3-hark-action-btn text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
                                >
                                  {entityDetailSaving ? (
                                    <Loader2
                                      size={11}
                                      className="animate-spin"
                                    />
                                  ) : entityDetailSaved ? (
                                    <Check
                                      size={11}
                                      className="text-emerald-400"
                                    />
                                  ) : (
                                    <FolderHeart size={11} />
                                  )}
                                  <span>
                                    {entityDetailSaved ? '已存' : '存为歌单'}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>

                          {entityDetail.tracks.length === 0 ? (
                            <div className="py-12 text-center text-xs text-[var(--muted-foreground)]">
                              暂无曲目详情
                            </div>
                          ) : (
                            <TrackTable
                              rows={entityDetail.tracks.map((track) => ({
                                key: track.canonicalId,
                                track,
                              }))}
                              selectedTrackId={selectedTrackId}
                              savedIds={savedIds}
                              playlists={playlists}
                              onInspectTrack={onInspectTrack}
                              onToggleSave={onToggleSave}
                              onAddToPlaylist={onAddToPlaylist}
                              queueTracks={entityDetail.tracks}
                            />
                          )}
                        </div>
                      ) : entityDetailLoading || entityLoading ? (
                        <div className="py-16 flex items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]">
                          <Loader2 size={14} className="animate-spin" />
                          <span>加载中...</span>
                        </div>
                      ) : entityError ? (
                        <div className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
                          {entityError}
                        </div>
                      ) : (
                        <>
                          {activeEntityTab === 'artist' && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                              {(entityResults.artist?.artists ?? []).map(
                                (art) => (
                                  <button
                                    key={`${art.provider}_${art.id}`}
                                    type="button"
                                    onClick={() =>
                                      openEntityDetail(
                                        art.provider,
                                        'artist',
                                        art.id,
                                        art.name,
                                      )
                                    }
                                    className="m3-hark-panel m3-hark-panel-interactive rounded-2xl p-3.5 text-left flex flex-col items-center gap-2.5 cursor-pointer"
                                  >
                                    <CoverArt
                                      src={art.coverUrl}
                                      alt={art.name}
                                      className="w-16 h-16 rounded-full"
                                      iconSize={22}
                                    />
                                    <div className="w-full text-center space-y-0.5 min-w-0">
                                      <div className="text-[13px] font-medium text-[var(--foreground)] truncate">
                                        {art.name}
                                      </div>
                                      <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                                        {art.subtitle ||
                                          PROVIDER_UI_META[art.provider]?.name}
                                      </div>
                                    </div>
                                    <ProviderBadge
                                      provider={art.provider}
                                      compact
                                    />
                                  </button>
                                ),
                              )}
                              {(entityResults.artist?.artists ?? []).length ===
                                0 && (
                                <div className="col-span-full py-14 text-center space-y-3">
                                  <div className="text-xs text-[var(--muted-foreground)]">
                                    暂无相关歌手
                                  </div>
                                  {activePreset !== 'all' &&
                                    (() => {
                                      const allPreset = buildSourcePreset(
                                        'all',
                                        providers,
                                      );
                                      return allPreset ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onSourceSelectionChange(allPreset)
                                          }
                                          className="h-7 px-3 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                                        >
                                          切换全源重试
                                        </button>
                                      ) : null;
                                    })()}
                                </div>
                              )}
                            </div>
                          )}

                          {activeEntityTab === 'album' && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                              {(entityResults.album?.albums ?? []).map((al) => (
                                <button
                                  key={`${al.provider}_${al.id}`}
                                  type="button"
                                  onClick={() =>
                                    openEntityDetail(
                                      al.provider,
                                      'album',
                                      al.id,
                                      al.title,
                                    )
                                  }
                                  className="m3-hark-panel m3-hark-panel-interactive rounded-2xl p-3 text-left flex flex-col gap-2.5 cursor-pointer"
                                >
                                  <CoverArt
                                    src={al.coverUrl}
                                    alt={al.title}
                                    className="w-full aspect-square rounded-xl"
                                    iconSize={26}
                                  />
                                  <div className="space-y-0.5 min-w-0 flex-1">
                                    <div className="text-[13px] font-medium text-[var(--foreground)] truncate">
                                      {al.title}
                                    </div>
                                    <div className="text-[11.5px] text-[var(--muted-foreground)] truncate">
                                      {al.artists.join(' / ')}
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-between gap-2 pt-0.5">
                                    <ProviderBadge
                                      provider={al.provider}
                                      compact
                                    />
                                    <span className="text-[10.5px] font-mono text-[var(--muted-foreground)]">
                                      {al.releaseDate?.slice(0, 4) ||
                                        (al.trackCount
                                          ? `${al.trackCount} 首`
                                          : '')}
                                    </span>
                                  </div>
                                </button>
                              ))}
                              {(entityResults.album?.albums ?? []).length ===
                                0 && (
                                <div className="col-span-full py-14 text-center space-y-3">
                                  <div className="text-xs text-[var(--muted-foreground)]">
                                    暂无相关专辑
                                  </div>
                                  {activePreset !== 'all' &&
                                    (() => {
                                      const allPreset = buildSourcePreset(
                                        'all',
                                        providers,
                                      );
                                      return allPreset ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onSourceSelectionChange(allPreset)
                                          }
                                          className="h-7 px-3 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                                        >
                                          切换全源重试
                                        </button>
                                      ) : null;
                                    })()}
                                </div>
                              )}
                            </div>
                          )}

                          {activeEntityTab === 'playlist' && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                              {(entityResults.playlist?.playlists ?? []).map(
                                (pl) => (
                                  <button
                                    key={`${pl.provider}_${pl.id}`}
                                    type="button"
                                    onClick={() =>
                                      openEntityDetail(
                                        pl.provider,
                                        'playlist',
                                        pl.id,
                                        pl.title,
                                      )
                                    }
                                    className="m3-hark-panel m3-hark-panel-interactive rounded-2xl p-3 text-left flex flex-col gap-2.5 cursor-pointer"
                                  >
                                    <CoverArt
                                      src={pl.coverUrl}
                                      alt={pl.title}
                                      className="w-full aspect-square rounded-xl"
                                      iconSize={26}
                                    />
                                    <div className="space-y-0.5 min-w-0 flex-1">
                                      <div className="text-[13px] font-medium text-[var(--foreground)] truncate">
                                        {pl.title}
                                      </div>
                                      <div className="text-[11.5px] text-[var(--muted-foreground)] truncate">
                                        {pl.creator ||
                                          PROVIDER_UI_META[pl.provider]?.name}
                                      </div>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 pt-0.5">
                                      <ProviderBadge
                                        provider={pl.provider}
                                        compact
                                      />
                                      {pl.trackCount ? (
                                        <span className="text-[10.5px] font-mono text-[var(--muted-foreground)]">
                                          {pl.trackCount} 首
                                        </span>
                                      ) : null}
                                    </div>
                                  </button>
                                ),
                              )}
                              {(entityResults.playlist?.playlists ?? [])
                                .length === 0 && (
                                <div className="col-span-full py-14 text-center space-y-3">
                                  <div className="text-xs text-[var(--muted-foreground)]">
                                    暂无相关歌单
                                  </div>
                                  {activePreset !== 'all' &&
                                    (() => {
                                      const allPreset = buildSourcePreset(
                                        'all',
                                        providers,
                                      );
                                      return allPreset ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onSourceSelectionChange(allPreset)
                                          }
                                          className="h-7 px-3 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                                        >
                                          切换全源重试
                                        </button>
                                      ) : null;
                                    })()}
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
       * CHAT MODE — Full Hark OS Control Panel, Ambient Wash & Live Handoff
       * ==================================================================== */}
      {sessionMode === 'chat' && (
        <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Hark Persistent Left-Margin Stacked Clock (reveals when sidebar collapses, blurs out when sidebar opens) */}
          <HarkClock
            visible={!sidebarOpen && !compactMode}
            scrollContainerRef={chatScrollRef}
            messageCount={chatMessages.length}
          />

          {/* Unified Scroll Stage: Hark Fluid Centered Column (._1rkfhlb4 clamp math) */}
          <div
            ref={chatScrollRef}
            className="relative z-10 flex-1 overflow-y-auto m3-no-scrollbar pt-3 pb-32"
          >
            {chatMessages.length === 0 && !chatLoading ? (
              <div className="m3-hark-stream-shell min-h-full flex flex-col justify-center py-4 space-y-4">
                {/* Quiet Editorial Greeting */}
                <div className="px-1">
                  <div className="text-[22px] font-normal tracking-[-0.02em] text-[var(--foreground)]/90">
                    {getTimeGreeting()}，想听点什么
                  </div>
                </div>

                {chatError && (
                  <div className="px-4 py-3 rounded-[22px] border border-rose-500/30 bg-rose-500/12 backdrop-blur-md flex items-center justify-between gap-3 text-rose-400 text-xs">
                    <span>{chatError}</span>
                    {(chatError.includes('Settings') ||
                      chatError.includes('API') ||
                      chatError.includes('配置')) && (
                      <button
                        type="button"
                        onClick={onOpenAiSettings}
                        className="h-7 px-3 rounded-full m3-hark-cta text-[11px] font-medium shrink-0 cursor-pointer"
                      >
                        去配置
                      </button>
                    )}
                  </div>
                )}

                {/* Panel A: Live Now Playing / Last Played Hark Widget Card */}
                {focusTrack && (
                  <div className="m3-hark-panel rounded-[24px] p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3.5">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <div
                        onClick={() => onInspectTrack(focusTrack)}
                        className="relative w-13 h-13 shrink-0 cursor-pointer group"
                      >
                        <CoverArt
                          src={focusTrack.coverUrl}
                          alt={focusTrack.title}
                          className="w-13 h-13 rounded-2xl shadow-sm"
                          iconSize={20}
                        />
                        {focusIsPlaying && (
                          <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-full bg-black/60 backdrop-blur-xs">
                            <span className="m3-eq" aria-hidden="true">
                              <span />
                              <span />
                              <span />
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                          {activeTrack ? 'Now Playing' : 'Last Played'}
                        </div>
                        <div className="text-[14.5px] font-medium text-[var(--foreground)] truncate mt-0.5">
                          {focusTrack.title}
                        </div>
                        <div className="text-xs text-[var(--muted-foreground)] truncate mt-0.5">
                          {focusTrack.artists.join(' / ')}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (activeTrack?.canonicalId === focusTrack.canonicalId) {
                            togglePlay();
                          } else {
                            playTrack(focusTrack);
                            onInspectTrack(focusTrack);
                          }
                        }}
                        title={focusIsPlaying ? '暂停' : 'Play'}
                        className="h-9 w-9 rounded-full m3-hark-cta flex items-center justify-center cursor-pointer"
                      >
                        {focusIsPlaying ? (
                          <Pause size={12.5} fill="currentColor" />
                        ) : (
                          <Play size={12.5} fill="currentColor" className="ml-0.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onSendChat(
                            `聊聊《${focusTrack.title}》（${focusTrack.artists.join(' / ')}）的编曲质感、氛围或值得留意的小细节`,
                          )
                        }
                        className="h-8.5 px-3.5 rounded-full m3-hark-action-btn text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Sparkles size={11} className="text-[var(--primary)]" />
                        <span>聊这首</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onSendChat(
                            `根据《${focusTrack.title}》的听感，推荐 5 首风格或情绪相近的延伸曲目`,
                          )
                        }
                        className="h-8.5 px-3.5 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                      >
                        找相似
                      </button>

                      {activeTrack && onOpenNowPlaying && (
                        <button
                          type="button"
                          onClick={onOpenNowPlaying}
                          title="Now Playing (L)"
                          className="h-8.5 w-8.5 rounded-full m3-hark-action-btn flex items-center justify-center cursor-pointer text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          <Maximize2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Panel B: Hark Signature Frosted Action Rows (inspired by hark.com action pills) */}
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onSendChat('顺着现在的时段和氛围，帮我选几首适合此刻听的歌')
                    }
                    className="w-full m3-hark-action-row rounded-[22px] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer m3-press"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="m3-hark-inline-pill h-8 px-3.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0">
                        <Sparkles size={11.5} />
                        <span>此刻氛围</span>
                      </span>
                      <span className="text-[13.5px] text-[var(--foreground)]/90 truncate">
                        顺着当下时段与心境，挑几首现在最对味的歌
                      </span>
                    </div>
                    <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0 mr-1" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onSendChat('帮我组一个适合专注与独处的纯音乐/轻电子歌单')
                    }
                    className="w-full m3-hark-action-row rounded-[22px] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer m3-press"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="m3-hark-inline-pill h-8 px-3.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0">
                        <Headphones size={11.5} />
                        <span>深夜专注</span>
                      </span>
                      <span className="text-[13.5px] text-[var(--foreground)]/90 truncate">
                        生成一份纯音乐与轻电子氛围歌单
                      </span>
                    </div>
                    <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0 mr-1" />
                  </button>

                  {recentTracks.length > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSendChat(
                          `根据我最近在听的${tasteSeedTitles || '歌'}，顺着这条审美线深挖几首小众但好听的新曲`,
                        )
                      }
                      className="w-full m3-hark-action-row rounded-[22px] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer m3-press"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span className="m3-hark-inline-pill h-8 px-3.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0">
                          <Disc3 size={11.5} />
                          <span>延展探索</span>
                        </span>
                        <span className="text-[13.5px] text-[var(--foreground)]/90 truncate">
                          从最近常听出发，深挖几首小众好听的新曲
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex -space-x-1.5">
                          {recentTracks.slice(0, 3).map((t) => (
                            <CoverArt
                              key={t.canonicalId}
                              src={t.coverUrl}
                              alt={t.title}
                              className="w-6 h-6 rounded-full ring-1 ring-white/30"
                              iconSize={10}
                            />
                          ))}
                        </div>
                        <ArrowRight size={14} className="text-[var(--muted-foreground)] mr-1" />
                      </div>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onSendChat('最近各平台有哪些值得一听的热门曲目或口碑新歌？')
                      }
                      className="w-full m3-hark-action-row rounded-[22px] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer m3-press"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="m3-hark-inline-pill h-8 px-3.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0">
                          <Disc3 size={11.5} />
                          <span>热门趋势</span>
                        </span>
                        <span className="text-[13.5px] text-[var(--foreground)]/90 truncate">
                          看看近期各音乐平台值得一听的热门与口碑新歌
                        </span>
                      </div>
                      <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0 mr-1" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="m3-hark-stream-shell space-y-3 pt-2 pb-4">
                {chatMessages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? chatMessages[idx - 1] : null;
                  const showDateDivider =
                    !prevMsg ||
                    new Date(msg.timestamp).toDateString() !==
                      new Date(prevMsg.timestamp).toDateString();

                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} data-chat-ts={msg.timestamp}>
                        {showDateDivider && (
                          <div className="text-center text-[12px] text-[var(--secondary-label)] py-2.5 select-none">
                            {formatChatDayDivider(msg.timestamp)}
                          </div>
                        )}
                        <div className="flex justify-end">
                          <div className="m3-hark-bubble-max min-h-[48px] flex items-center whitespace-pre-wrap m3-hark-bubble-user m3-hark-msg-enter px-4 py-[13.5px] text-[15px] leading-[1.42]">
                            {msg.text}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const isLast = msg.id === lastMessageId;

                  return (
                    <div
                      key={msg.id}
                      data-chat-ts={msg.timestamp}
                      className="group/msg space-y-2.5"
                    >
                      {showDateDivider && (
                        <div className="text-center text-[12px] text-[var(--secondary-label)] py-2.5 select-none">
                          {formatChatDayDivider(msg.timestamp)}
                        </div>
                      )}

                      <div className="m3-hark-bubble-max min-h-[48px] m3-hark-bubble-agent m3-hark-msg-enter px-4 py-[14px] text-[15px] leading-[1.48]">
                        <ChatMarkdown text={msg.text} />
                      </div>

                      {/* Subtle Hark Hover Actions beneath bubble */}
                      <div className="flex items-center gap-1.5 pl-2 opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(msg.text)
                              .catch(() => {});
                            setCopiedMsgId(msg.id);
                            setTimeout(
                              () =>
                                setCopiedMsgId((cur) =>
                                  cur === msg.id ? null : cur,
                                ),
                              1800,
                            );
                          }}
                          title="复制"
                          className="h-6 px-2.5 rounded-full text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          {copiedMsgId === msg.id ? (
                            <Check size={11} className="text-emerald-500" />
                          ) : (
                            <Copy size={11} />
                          )}
                          <span>{copiedMsgId === msg.id ? '已复制' : '复制'}</span>
                        </button>

                        {isLast && !chatLoading && onRetryLastChat && (
                          <button
                            type="button"
                            onClick={onRetryLastChat}
                            title="重试"
                            className="h-6 px-2.5 rounded-full text-[11.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <RotateCcw size={11} />
                            <span>重试</span>
                          </button>
                        )}
                      </div>

                      {msg.actionNote && (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/14 border border-emerald-500/28 text-emerald-400 text-[11.5px] backdrop-blur-md">
                          <Check size={11} />
                          <span>{msg.actionNote}</span>
                        </div>
                      )}

                      {msg.tracks && msg.tracks.length > 0 && (
                        <ChatMusicPanel
                          message={msg}
                          savedIds={savedIds}
                          selectedTrackId={selectedTrackId}
                          onInspectTrack={onInspectTrack}
                          onToggleSave={onToggleSave}
                          onSavePlaylist={onSaveChatPlaylist}
                        />
                      )}

                      {isLast &&
                        !chatLoading &&
                        msg.followUps &&
                        msg.followUps.length > 0 && (
                          <div className="pt-1 flex flex-wrap gap-1.5">
                            {msg.followUps.map((prompt) => (
                              <button
                                key={prompt}
                                type="button"
                                onClick={() => onSendChat(prompt)}
                                className="h-8 px-3.5 rounded-full m3-hark-action-btn text-[12px] text-[var(--foreground)]/85 hover:text-[var(--foreground)] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <span className="opacity-50">→</span>
                                <span>{prompt}</span>
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  );
                })}

                {/* Transparent Hark Live Handoff Activity Card */}
                {chatLoading && (
                  <div className="m3-hark-panel m3-hark-handoff rounded-[24px] p-4 space-y-2 max-w-md">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--muted-foreground)]">
                        <span className="m3-typing-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        <span>{shortModel} · Live</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={onAbortChat}
                          className="px-2.5 py-0.5 rounded-full m3-hark-action-btn text-[10.5px] cursor-pointer"
                        >
                          Stop
                        </button>
                      </div>
                    </div>

                    <div className="text-xs text-[var(--foreground)]/85">
                      {HANDOFF_STEPS[handoffStepIdx]}
                    </div>
                  </div>
                )}

                {chatError && (
                  <div className="px-4 py-3 rounded-[22px] border border-rose-500/30 bg-rose-500/12 backdrop-blur-md flex items-center justify-between gap-3 text-rose-400 text-xs">
                    <span>{chatError}</span>
                    {(chatError.includes('Settings') ||
                      chatError.includes('API') ||
                      chatError.includes('配置')) && (
                      <button
                        type="button"
                        onClick={onOpenAiSettings}
                        className="h-7 px-3 rounded-full m3-hark-cta text-[11px] font-medium shrink-0 cursor-pointer"
                      >
                        去配置
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Persistent Bottom-Docked Hark 48px Floating Pill Composer (Verbatim ._1rkfhlb4 fluid clamp) */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 pb-3 pt-2">
            <div className="pointer-events-auto m3-hark-stream-shell">
              <ChatComposerCard
                input={chatInput}
                onInputChange={setChatInput}
                onSend={(text) => {
                  setChatInput('');
                  onSendChat(text);
                }}
                onAbort={onAbortChat}
                loading={chatLoading}
                includeNowPlaying={includeNowPlayingContext}
                onToggleIncludeNowPlaying={onToggleIncludeNowPlayingContext}
                activeTrack={activeTrack}
                placeholder={
                  chatMessages.length === 0
                    ? '给 M3 发消息，或直接点歌...'
                    : '给 M3 发消息'
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
