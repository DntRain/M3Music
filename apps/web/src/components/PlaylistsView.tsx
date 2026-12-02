import { useCallback, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Cloud,
  Download,
  ExternalLink,
  FolderPlus,
  ListMusic,
  Loader2,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CanonicalTrack,
  CloudPlaylistSummary,
  CloudPlaylistsResponse,
  Playlist,
  ProviderId,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { api, PROVIDER_UI_META } from '../lib/api';
import { CoverArt } from './CoverArt';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { TrackTable, type TrackTableRow } from './TrackTable';

export function PlaylistsView({
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  mode,
  onModeChange,
  playlists,
  selectedPlaylistId,
  cloudData,
  cloudLoading,
  cloudError,
  onRefreshCloud,
  selectedTrackId,
  savedIds,
  inspectorOpen,
  onToggleInspector,
  onCreatePlaylist,
  onDeletePlaylist,
  onAddToPlaylist,
  onRemoveItem,
  onImportPlaylist,
  onToggleSave,
  onInspectTrack,
}: {
  compactMode?: boolean;
  onSelectTopMode?: (mode: TopCapsuleMode) => void;
  onOpenPalette?: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  mode: 'local' | 'cloud';
  onModeChange: (mode: 'local' | 'cloud') => void;
  playlists: Playlist[];
  selectedPlaylistId: string;
  cloudData: CloudPlaylistsResponse | null;
  cloudLoading: boolean;
  cloudError: string | null;
  onRefreshCloud: () => void;
  selectedTrackId?: string;
  savedIds: Set<string>;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onCreatePlaylist: (name: string, description?: string) => Promise<void>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => Promise<void>;
  onRemoveItem: (playlistId: string, itemId: string) => Promise<void>;
  onImportPlaylist: (name: string, tracks: CanonicalTrack[]) => Promise<void>;
  onToggleSave: (track: CanonicalTrack) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
}) {
  const { playTrack } = usePlayer();
  const [newName, setNewName] = useState('');

  // Cloud playlist state
  const [cloudFilter, setCloudFilter] = useState<'all' | ProviderId>('all');
  const [selectedCloud, setSelectedCloud] =
    useState<CloudPlaylistSummary | null>(null);
  const [cloudTracks, setCloudTracks] = useState<CanonicalTrack[]>([]);
  const [cloudPage, setCloudPage] = useState(1);
  const [cloudHasMore, setCloudHasMore] = useState(false);
  const [cloudNextCursor, setCloudNextCursor] = useState<string | undefined>();
  const [cloudTotalCount, setCloudTotalCount] = useState<number | undefined>();
  const [cloudTracksLoading, setCloudTracksLoading] = useState(false);
  const [cloudTracksLoadingMore, setCloudTracksLoadingMore] = useState(false);
  const [cloudTracksError, setCloudTracksError] = useState<string | null>(null);
  const [importingCloud, setImportingCloud] = useState(false);

  const activePlaylist =
    playlists.find((p) => p.id === selectedPlaylistId) ?? playlists[0] ?? null;

  const localRows: TrackTableRow[] = useMemo(() => {
    if (!activePlaylist?.items) return [];
    return activePlaylist.items.map((item) => ({
      key: item.id,
      track: item.track,
      removeAction: {
        title: '移除',
        onRemove: () => void onRemoveItem(activePlaylist.id, item.id),
      },
    }));
  }, [activePlaylist, onRemoveItem]);

  const cloudProviders = useMemo(() => {
    if (!cloudData) return [];
    const seen = new Set<ProviderId>();
    const out: ProviderId[] = [];
    for (const pl of cloudData.playlists) {
      if (!seen.has(pl.provider)) {
        seen.add(pl.provider);
        out.push(pl.provider);
      }
    }
    return out;
  }, [cloudData]);

  const effectiveCloudFilter =
    cloudFilter === 'all' || cloudProviders.includes(cloudFilter)
      ? cloudFilter
      : 'all';

  const visibleCloudPlaylists = useMemo(() => {
    if (!cloudData) return [];
    if (effectiveCloudFilter === 'all') return cloudData.playlists;
    return cloudData.playlists.filter(
      (pl) => pl.provider === effectiveCloudFilter,
    );
  }, [cloudData, effectiveCloudFilter]);

  const loadCloudDetail = useCallback(
    async (
      summary: CloudPlaylistSummary,
      opts: { reset: boolean; page?: number; cursor?: string },
    ) => {
      if (opts.reset) {
        setSelectedCloud(summary);
        setCloudTracks([]);
        setCloudPage(1);
        setCloudHasMore(false);
        setCloudNextCursor(undefined);
        setCloudTotalCount(summary.trackCount);
        setCloudTracksError(null);
        setCloudTracksLoading(true);
      } else {
        setCloudTracksLoadingMore(true);
      }

      try {
        const res = await api.getCloudPlaylistTracks(
          summary.provider,
          summary.id,
          {
            page: opts.page ?? 1,
            limit: 50,
            cursor: opts.cursor,
            title: summary.title,
          },
        );
        setCloudPage(res.page);
        setCloudHasMore(res.hasMore);
        setCloudNextCursor(res.nextCursor);
        if (res.totalCount !== undefined) {
          setCloudTotalCount(res.totalCount);
        } else if (res.playlist.trackCount !== undefined) {
          setCloudTotalCount(res.playlist.trackCount);
        }

        if (opts.reset) {
          setCloudTracks(res.tracks);
        } else {
          setCloudTracks((prev) => {
            const seen = new Set(prev.map((t) => t.canonicalId));
            const next = [...prev];
            for (const t of res.tracks) {
              if (!seen.has(t.canonicalId)) {
                seen.add(t.canonicalId);
                next.push(t);
              }
            }
            return next;
          });
        }
      } catch (err) {
        setCloudTracksError(err instanceof Error ? err.message : String(err));
      } finally {
        setCloudTracksLoading(false);
        setCloudTracksLoadingMore(false);
      }
    },
    [],
  );

  const cloudRows: TrackTableRow[] = useMemo(() => {
    if (!selectedCloud) return [];
    return cloudTracks.map((track) => ({
      key: `${selectedCloud.provider}_${selectedCloud.id}_${track.canonicalId}`,
      track,
      preferredProvider: selectedCloud.provider,
    }));
  }, [selectedCloud, cloudTracks]);

  const handleExport = (pl: Playlist) => {
    const data = JSON.stringify(
      {
        name: pl.name,
        description: pl.description,
        exportedAt: new Date().toISOString(),
        tracks: (pl.items ?? []).map((i) => i.track),
      },
      null,
      2,
    );
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pl.name.replace(/[^\w\u4e00-\u9fff-]+/g, '_')}.m3.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        name?: string;
        tracks?: CanonicalTrack[];
      };
      if (Array.isArray(parsed.tracks)) {
        await onImportPlaylist(
          parsed.name || file.name.replace(/\.json$/i, ''),
          parsed.tracks,
        );
      }
    } catch {
      // ignore invalid json
    } finally {
      e.target.value = '';
    }
  };

  const handleImportCloudToLocal = async () => {
    if (!selectedCloud || cloudTracks.length === 0 || importingCloud) return;
    setImportingCloud(true);
    try {
      await onImportPlaylist(selectedCloud.title, cloudTracks);
    } finally {
      setImportingCloud(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-transparent">
      {/* Borderless T3 Topbar */}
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
        <div className="flex items-center gap-2.5 min-w-0 text-[14px]">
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
          {compactMode && onOpenPalette && !(mode === 'cloud' && selectedCloud) && (
            <button
              type="button"
              onClick={onOpenPalette}
              title="全局搜索与命令 (⌘K)"
              className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
            >
              <Search size={16} strokeWidth={1.85} />
            </button>
          )}

          {mode === 'cloud' && selectedCloud ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectedCloud(null);
                  setCloudTracks([]);
                  setCloudTracksError(null);
                }}
                className="h-11 px-4 rounded-full m3-hark-orb-btn flex items-center gap-1.5 text-[14px] font-medium cursor-pointer shrink-0 no-drag"
              >
                <ArrowLeft size={14} />
                <span>云端</span>
              </button>
              {!compactMode && (
                <>
                  <span className="text-[var(--muted-foreground)]/50">/</span>
                  <span className="font-medium text-[var(--foreground)] truncate">
                    {selectedCloud.title}
                  </span>
                </>
              )}
            </>
          ) : !compactMode ? (
            <>
              <div className="flex items-center rounded-full m3-hark-switcher p-[2px] shrink-0 no-drag">
                <button
                  type="button"
                  onClick={() => onModeChange('local')}
                  className={`h-[42px] px-5 rounded-full text-[15px] font-medium cursor-pointer m3-press transition-colors ${
                    mode === 'local'
                      ? 'm3-hark-tab-active'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  本地
                </button>
                <button
                  type="button"
                  onClick={() => onModeChange('cloud')}
                  className={`h-[42px] px-5 rounded-full text-[15px] font-medium cursor-pointer m3-press transition-colors ${
                    mode === 'cloud'
                      ? 'm3-hark-tab-active'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  云端
                </button>
              </div>

              {mode === 'local' && activePlaylist && (
                <>
                  <span className="text-[var(--muted-foreground)]/50">/</span>
                  <span className="font-medium text-[var(--foreground)] truncate">
                    {activePlaylist.name}
                  </span>
                </>
              )}

              {mode === 'cloud' && cloudProviders.length > 1 && (
                <div className="flex items-center gap-1 ml-1 overflow-x-auto no-drag">
                  <button
                    type="button"
                    onClick={() => setCloudFilter('all')}
                    className={`h-6 px-2 rounded-md text-[11px] shrink-0 cursor-pointer transition-colors ${
                      effectiveCloudFilter === 'all'
                        ? 'bg-[var(--accent)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]/60'
                    }`}
                  >
                    全部
                  </button>
                  {cloudProviders.map((pid) => {
                    const meta = PROVIDER_UI_META[pid];
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => setCloudFilter(pid)}
                        className={`h-6 px-2 rounded-md text-[11px] shrink-0 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          effectiveCloudFilter === pid
                            ? 'bg-[var(--accent)] text-[var(--foreground)] font-medium'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]/60'
                        }`}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta?.color ?? '#a3a3a3' }}
                        />
                        <span>{meta?.short ?? pid}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : null}
        </div>

        {compactMode && onSelectTopMode && (
          <HarkTopModeSwitcher
            showHubTab
            activeMode="hub"
            onSelectMode={onSelectTopMode}
          />
        )}

        <div className="flex items-center gap-0.5 shrink-0">
          {mode === 'local' && activePlaylist && (
            <>
              <button
                type="button"
                disabled={localRows.length === 0}
                onClick={() => {
                  const list = localRows.map((r) => r.track);
                  if (list.length > 0) playTrack(list[0], undefined, list);
                }}
                title="播放"
                className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 cursor-pointer transition-colors"
              >
                <Play size={13} fill="currentColor" className="ml-0.5" />
              </button>
              <button
                type="button"
                onClick={() => handleExport(activePlaylist)}
                title="导出"
                className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
              >
                <Download size={14} />
              </button>
              <button
                type="button"
                onClick={() => void onDeletePlaylist(activePlaylist.id)}
                title="删除"
                className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-rose-400 hover:bg-[var(--accent)] cursor-pointer transition-colors"
              >
                <Trash2 size={14} />
              </button>
            </>
          )}

          {mode === 'local' && (
            <label
              title="导入"
              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
            >
              <Upload size={14} />
              <input
                type="file"
                accept=".json"
                onChange={handleImportFile}
                className="hidden"
              />
            </label>
          )}

          {mode === 'cloud' && !selectedCloud && (
            <button
              type="button"
              onClick={onRefreshCloud}
              disabled={cloudLoading}
              title="刷新"
              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-45 cursor-pointer transition-colors"
            >
              <RefreshCw
                size={13}
                className={cloudLoading ? 'animate-spin' : ''}
              />
            </button>
          )}

          {mode === 'cloud' && selectedCloud && (
            <>
              <button
                type="button"
                disabled={cloudTracks.length === 0}
                onClick={() => {
                  if (cloudTracks.length > 0) {
                    playTrack(
                      cloudTracks[0],
                      selectedCloud.provider,
                      cloudTracks,
                    );
                    onInspectTrack(cloudTracks[0]);
                  }
                }}
                title="播放"
                className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 cursor-pointer transition-colors"
              >
                <Play size={13} fill="currentColor" className="ml-0.5" />
              </button>
              <button
                type="button"
                disabled={cloudTracks.length === 0 || importingCloud}
                onClick={() => void handleImportCloudToLocal()}
                title="导入到本地歌单"
                className="h-7 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                {importingCloud ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <FolderPlus size={12} />
                )}
                <span>导入</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void loadCloudDetail(selectedCloud, { reset: true, page: 1 })
                }
                disabled={cloudTracksLoading}
                title="刷新"
                className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-45 cursor-pointer transition-colors"
              >
                <RefreshCw
                  size={13}
                  className={cloudTracksLoading ? 'animate-spin' : ''}
                />
              </button>
              {selectedCloud.externalUrl && (
                <a
                  href={selectedCloud.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="原平台打开"
                  className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] transition-colors"
                >
                  <ExternalLink size={13} />
                </a>
              )}
            </>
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

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-3">
        <div className="max-w-[var(--workspace-content-max-width)] mx-auto h-full">
          {mode === 'local' ? (
            !activePlaylist ? (
              <div className="h-full flex flex-col items-center justify-center py-20">
                <div className="w-full max-w-xs space-y-4 text-center">
                  <ListMusic
                    size={18}
                    className="mx-auto text-[var(--muted-foreground)] opacity-35"
                  />
                  <div className="text-xs text-[var(--muted-foreground)]">
                    暂无歌单
                  </div>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newName.trim()) return;
                      await onCreatePlaylist(newName.trim());
                      setNewName('');
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="歌单名..."
                      className="flex-1 h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--border)] focus:border-[var(--primary)] focus:outline-none text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!newName.trim()}
                      className="h-8 px-3 rounded-lg bg-[var(--foreground)] text-[var(--background)] disabled:opacity-35 text-xs font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>创建</span>
                    </button>
                  </form>
                </div>
              </div>
            ) : (
              <div className="pb-8">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-4 border-b border-[var(--border)]">
                  <div className="flex items-center gap-4 min-w-0">
                    <CoverArt
                      src={localRows[0]?.track.coverUrl}
                      alt={activePlaylist.name}
                      className="w-16 h-16 rounded-xl shrink-0"
                      iconSize={22}
                    />
                    <div className="min-w-0">
                      <h1 className="text-lg font-semibold tracking-tight text-[var(--foreground)] truncate">
                        {activePlaylist.name}
                      </h1>
                      <div className="text-xs text-[var(--muted-foreground)] mt-1 flex items-center gap-2">
                        <span className="font-mono">
                          {localRows.length} 首
                        </span>
                        {activePlaylist.description && (
                          <span className="truncate">
                            · {activePlaylist.description}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={localRows.length === 0}
                      onClick={() => {
                        const list = localRows.map((r) => r.track);
                        if (list.length > 0) playTrack(list[0], undefined, list);
                      }}
                      className="h-8.5 px-4 rounded-full m3-hark-cta text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-35 cursor-pointer"
                    >
                      <Play size={12} fill="currentColor" className="ml-0.5" />
                      <span>播放</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport(activePlaylist)}
                      className="h-8.5 px-3.5 rounded-full m3-hark-action-btn text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download size={12} />
                      <span>导出</span>
                    </button>
                  </div>
                </div>

                {localRows.length === 0 ? (
                  <div className="m3-hark-panel rounded-[24px] flex flex-col items-center justify-center text-xs text-[var(--muted-foreground)] py-20">
                    空歌单
                  </div>
                ) : (
                  <div className="m3-hark-panel rounded-[24px] p-2">
                    <TrackTable
                      rows={localRows}
                      selectedTrackId={selectedTrackId}
                      savedIds={savedIds}
                      onInspectTrack={onInspectTrack}
                      onToggleSave={onToggleSave}
                      queueTracks={localRows.map((r) => r.track)}
                    />
                  </div>
                )}
              </div>
            )
          ) : selectedCloud ? (
            <div className="pb-10">
              {(() => {
                const cloudMeta = PROVIDER_UI_META[selectedCloud.provider];
                return (
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-4 border-b border-[var(--border)]">
                    <div className="flex items-center gap-4 min-w-0">
                      <CoverArt
                        src={
                          selectedCloud.coverUrl || cloudTracks[0]?.coverUrl
                        }
                        alt={selectedCloud.title}
                        className="w-16 h-16 rounded-xl shrink-0"
                        iconSize={22}
                      />
                      <div className="min-w-0">
                        <h1 className="text-lg font-semibold tracking-tight text-[var(--foreground)] truncate">
                          {selectedCloud.title}
                        </h1>
                        <div className="text-xs text-[var(--muted-foreground)] mt-1 flex items-center gap-1.5 truncate">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: cloudMeta?.color ?? '#a3a3a3',
                            }}
                          />
                          <span>{cloudMeta?.name ?? selectedCloud.provider}</span>
                          {cloudTotalCount !== undefined && (
                            <span className="font-mono">
                              · {cloudTotalCount} 首
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={cloudTracks.length === 0}
                        onClick={() => {
                          if (cloudTracks.length > 0) {
                            playTrack(
                              cloudTracks[0],
                              selectedCloud.provider,
                              cloudTracks,
                            );
                            onInspectTrack(cloudTracks[0]);
                          }
                        }}
                        className="h-8.5 px-4 rounded-full m3-hark-cta text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-35 cursor-pointer"
                      >
                        <Play size={12} fill="currentColor" className="ml-0.5" />
                        <span>播放</span>
                      </button>
                      <button
                        type="button"
                        disabled={cloudTracks.length === 0 || importingCloud}
                        onClick={() => void handleImportCloudToLocal()}
                        className="h-8.5 px-3.5 rounded-full m3-hark-action-btn text-xs disabled:opacity-35 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {importingCloud ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <FolderPlus size={12} />
                        )}
                        <span>导入</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {cloudTracksError && (
                <div className="mb-3 px-4 py-2.5 rounded-[18px] border border-rose-500/30 bg-rose-500/12 text-rose-400 text-xs">
                  {cloudTracksError}
                </div>
              )}

              {cloudTracksLoading && cloudTracks.length === 0 ? (
                <div className="flex items-center justify-center py-24 gap-2 text-xs text-[var(--muted-foreground)]">
                  <Loader2 size={14} className="animate-spin" />
                  <span>加载中...</span>
                </div>
              ) : cloudRows.length === 0 ? (
                <div className="m3-hark-panel rounded-[24px] text-center py-20 text-xs text-[var(--muted-foreground)]">
                  空歌单
                </div>
              ) : (
                <>
                  <div className="m3-hark-panel rounded-[24px] p-2">
                    <TrackTable
                      rows={cloudRows}
                      selectedTrackId={selectedTrackId}
                      savedIds={savedIds}
                      playlists={playlists}
                      onInspectTrack={onInspectTrack}
                      onToggleSave={onToggleSave}
                      onAddToPlaylist={(pid, t) => void onAddToPlaylist(pid, t)}
                      queueTracks={cloudTracks}
                    />
                  </div>

                  {cloudHasMore && (
                    <div className="pt-4 pb-2 flex items-center justify-end">
                      <button
                        type="button"
                        disabled={cloudTracksLoadingMore}
                        onClick={() =>
                          void loadCloudDetail(selectedCloud, {
                            reset: false,
                            page: cloudPage + 1,
                            cursor: cloudNextCursor,
                          })
                        }
                        className="h-7 px-3 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-xs text-[var(--foreground)] disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        {cloudTracksLoadingMore && (
                          <Loader2 size={11} className="animate-spin" />
                        )}
                        <span>
                          {cloudTracksLoadingMore ? '加载中...' : '加载更多'}
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="pb-10">
              {cloudError && (
                <div className="mb-3 px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
                  {cloudError}
                </div>
              )}

              {!cloudData && cloudLoading ? (
                <div className="flex items-center justify-center py-24 gap-2 text-xs text-[var(--muted-foreground)]">
                  <Loader2 size={14} className="animate-spin" />
                  <span>加载中...</span>
                </div>
              ) : visibleCloudPlaylists.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center py-24 gap-2 text-xs text-[var(--muted-foreground)]">
                  <Cloud size={18} className="opacity-35" />
                  <span>暂无云端歌单</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-5 pt-2 pb-10">
                  {visibleCloudPlaylists.map((pl) => {
                    const meta = PROVIDER_UI_META[pl.provider];
                    return (
                      <button
                        key={`${pl.provider}_${pl.id}`}
                        type="button"
                        onClick={() =>
                          void loadCloudDetail(pl, { reset: true, page: 1 })
                        }
                        className="group text-left cursor-pointer focus:outline-none"
                      >
                        <div className="relative aspect-square w-full rounded-xl overflow-hidden m3-cover">
                          <CoverArt
                            src={pl.coverUrl}
                            alt={pl.title}
                            className="w-full h-full rounded-xl transition-transform duration-200 group-hover:scale-[1.02]"
                            iconSize={28}
                          />
                          <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-white text-[10px] font-medium flex items-center gap-1">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{
                                backgroundColor: meta?.color ?? '#a3a3a3',
                              }}
                            />
                            <span>{meta?.short ?? pl.provider}</span>
                          </div>
                        </div>

                        <div className="mt-2.5 text-[13px] font-medium text-[var(--foreground)] truncate leading-snug">
                          {pl.title}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[var(--muted-foreground)] flex items-center gap-1.5 truncate leading-snug">
                          <span>{meta?.name ?? pl.provider}</span>
                          {pl.trackCount !== undefined ? (
                            <span className="font-mono opacity-85">
                              · {pl.trackCount} 首
                            </span>
                          ) : pl.subtitle ? (
                            <span className="truncate opacity-85">
                              · {pl.subtitle}
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
