import { tr, trackCount, useLanguage } from '../lib/i18n';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Cloud,
  Download,
  ExternalLink,
  FolderPlus,
  ListMusic,
  Loader2,
  PanelLeft,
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
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { api, PROVIDER_UI_META } from '../lib/api';
import { CoverArt } from './CoverArt';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { TrackTable, type TrackTableRow } from './TrackTable';

const toolbarAction =
  'm3-hark-orb-btn no-drag size-11 @max-[720px]:size-8 @max-[400px]:size-7 rounded-full inline-flex shrink-0 items-center justify-center cursor-pointer disabled:opacity-40';

const detailAction =
  'size-11 @max-[460px]:size-9 @max-[220px]:size-7 rounded-full inline-flex shrink-0 items-center justify-center cursor-pointer disabled:opacity-40';
const secondaryAction = `m3-hark-orb-btn ${detailAction}`;
const actionGroup = 'flex flex-wrap items-center gap-2 @max-[220px]:gap-1';

export function PlaylistsView({
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  mode,
  playlists,
  selectedPlaylistId,
  selectedCloud,
  onSelectCloud,
  cloudData,
  cloudLoading,
  cloudError,
  onRefreshCloud,
  selectedTrackId,
  savedIds,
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
  playlists: Playlist[];
  selectedPlaylistId: string;
  selectedCloud: CloudPlaylistSummary | null;
  onSelectCloud: (playlist: CloudPlaylistSummary | null) => void;
  cloudData: CloudPlaylistsResponse | null;
  cloudLoading: boolean;
  cloudError: string | null;
  onRefreshCloud: () => void;
  selectedTrackId?: string;
  savedIds: Set<string>;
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
  const detailRequest = useRef(0);
  const loadedCloud = useRef<CloudPlaylistSummary | null>(null);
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

  const language = useLanguage();
  const localRows: TrackTableRow[] = useMemo(() => {
    if (!activePlaylist?.items) return [];
    return activePlaylist.items.map((item) => ({
      key: item.id,
      track: item.track,
      removeAction: {
        title: tr('移除'),
        onRemove: () => void onRemoveItem(activePlaylist.id, item.id),
      },
    }));
  }, [activePlaylist, onRemoveItem, language]);

  const cloudPlaylists = cloudData?.playlists ?? [];

  const loadCloudDetail = useCallback(
    async (
      summary: CloudPlaylistSummary,
      opts: { reset: boolean; page?: number; cursor?: string },
    ) => {
      const request = ++detailRequest.current;
      if (opts.reset) {
        setCloudTracksLoadingMore(false);
        if (loadedCloud.current !== summary) {
          loadedCloud.current = null;
          setCloudTracks([]);
          setCloudPage(1);
          setCloudHasMore(false);
          setCloudNextCursor(undefined);
          setCloudTotalCount(summary.trackCount);
        }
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
        if (request !== detailRequest.current) return;
        setCloudPage(res.page);
        setCloudHasMore(res.hasMore);
        setCloudNextCursor(res.nextCursor);
        if (res.totalCount !== undefined) {
          setCloudTotalCount(res.totalCount);
        } else if (res.playlist.trackCount !== undefined) {
          setCloudTotalCount(res.playlist.trackCount);
        }

        if (opts.reset) {
          loadedCloud.current = summary;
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
        if (request === detailRequest.current) {
          setCloudTracksError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (request === detailRequest.current) {
          setCloudTracksLoading(false);
          setCloudTracksLoadingMore(false);
        }
      }
    },
    [],
  );

  useLayoutEffect(() => {
    if (!selectedCloud) return;
    if (loadedCloud.current !== selectedCloud) {
      void loadCloudDetail(selectedCloud, { reset: true });
    } else {
      setCloudTracksLoading(false);
      setCloudTracksLoadingMore(false);
    }
    return () => {
      // Ignore late pages from a playlist the user has already left.
      detailRequest.current++;
    };
  }, [selectedCloud, loadCloudDetail]);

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

  const importFileAction = (
    <label
      title={tr('导入')}
      className={`${secondaryAction} focus-within:ring-2 focus-within:ring-current`}
    >
      <Upload size={16} />
      <input
        type="file"
        accept=".json"
        aria-label={tr('导入')}
        onChange={handleImportFile}
        className="sr-only"
      />
    </label>
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-transparent">
      {/* Borderless T3 Topbar */}
      <header
        className="relative m3-workspace-header m3-header-after-sidebar @container flex items-center justify-between gap-2 shrink-0 drag-region"
      >
        <div className="flex items-center gap-2 min-w-0 text-[14px]">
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
          {compactMode && onOpenPalette && !(mode === 'cloud' && selectedCloud) && (
            <button
              type="button"
              onClick={onOpenPalette}
              title={tr('全局搜索与命令 (⌘K)')}
              className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
            >
              <Search size={16} strokeWidth={1.85} />
            </button>
          )}

          {mode === 'cloud' && selectedCloud && (
            <button
              type="button"
              onClick={() => onSelectCloud(null)}
              title={tr('返回列表')}
              aria-label={tr('返回列表')}
              className={toolbarAction}
            >
              <ChevronLeft size={20} strokeWidth={1.85} aria-hidden="true" />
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

        <div className="flex items-center gap-2 @max-[720px]:gap-1 shrink-0">
          {mode === 'cloud' && !selectedCloud && (
            <button
              type="button"
              onClick={onRefreshCloud}
              disabled={cloudLoading}
              title={tr('刷新')}
              className={toolbarAction}
            >
              <RefreshCw size={16} className={cloudLoading ? 'animate-spin' : ''} />
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-3">
        <div className="@container max-w-[var(--workspace-content-max-width)] mx-auto h-full">
          {mode === 'local' ? (
            !activePlaylist ? (
              <div className="h-full flex flex-col items-center justify-center py-20">
                <div className="w-full max-w-xs space-y-4 text-center">
                  <ListMusic
                    size={18}
                    className="mx-auto text-[var(--muted-foreground)] opacity-35"
                  />
                  <div className="text-xs text-[var(--muted-foreground)]">
                    {tr('暂无歌单')}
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
                      placeholder={tr('歌单名...')}
                      className="min-w-0 flex-1 h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--border)] focus:border-[var(--primary)] focus:outline-none text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!newName.trim()}
                      className="h-8 px-3 rounded-lg bg-[var(--foreground)] text-[var(--background)] disabled:opacity-35 text-xs font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>{tr('创建')}</span>
                    </button>
                    {importFileAction}
                  </form>
                </div>
              </div>
            ) : (
              <div className="pb-8">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-4 border-b border-[var(--border)]">
                  <div className="flex flex-1 basis-52 items-center gap-4 min-w-0">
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
                          {trackCount(localRows.length)}
                        </span>
                        {activePlaylist.description && (
                          <span className="truncate">
                            · {activePlaylist.description}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className={actionGroup}>
                    <button
                      type="button"
                      disabled={localRows.length === 0}
                      onClick={() => {
                        const list = localRows.map((r) => r.track);
                        if (list.length > 0) playTrack(list[0], undefined, list);
                      }}
                      title={tr('播放')}
                      aria-label={tr('播放')}
                      className={`m3-hark-cta ${detailAction}`}
                    >
                      <Play size={14} fill="currentColor" className="ml-0.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport(activePlaylist)}
                      title={tr('导出')}
                      aria-label={tr('导出')}
                      className={secondaryAction}
                    >
                      <Download size={16} />
                    </button>
                    {importFileAction}
                    <button
                      type="button"
                      onClick={() => void onDeletePlaylist(activePlaylist.id)}
                      title={tr('删除')}
                      aria-label={tr('删除')}
                      className={`${secondaryAction} hover:text-rose-400!`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                {localRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-xs text-[var(--muted-foreground)] py-20">
                    {tr('空歌单')}
                  </div>
                ) : (
                  <TrackTable
                    rows={localRows}
                    selectedTrackId={selectedTrackId}
                    savedIds={savedIds}
                    onInspectTrack={onInspectTrack}
                    onToggleSave={onToggleSave}
                    queueTracks={localRows.map((r) => r.track)}
                  />
                )}
              </div>
            )
          ) : selectedCloud ? (
            <div className="pb-10">
              {(() => {
                const cloudMeta = PROVIDER_UI_META[selectedCloud.provider];
                return (
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-4 border-b border-[var(--border)]">
                    <div className="flex flex-1 basis-52 items-center gap-4 min-w-0">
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
                              · {trackCount(cloudTotalCount)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className={actionGroup}>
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
                        title={tr('播放')}
                        aria-label={tr('播放')}
                        className={`m3-hark-cta ${detailAction}`}
                      >
                        <Play size={14} fill="currentColor" className="ml-0.5" />
                      </button>
                      <button
                        type="button"
                        disabled={cloudTracks.length === 0 || importingCloud}
                        onClick={() => void handleImportCloudToLocal()}
                        title={tr('导入到本地歌单')}
                        aria-label={tr('导入到本地歌单')}
                        className={secondaryAction}
                      >
                        {importingCloud ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <FolderPlus size={16} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void loadCloudDetail(selectedCloud, { reset: true, page: 1 })
                        }
                        disabled={cloudTracksLoading}
                        title={tr('刷新')}
                        aria-label={tr('刷新')}
                        className={secondaryAction}
                      >
                        <RefreshCw
                          size={16}
                          className={cloudTracksLoading ? 'animate-spin' : ''}
                        />
                      </button>
                      {selectedCloud.externalUrl && (
                        <a
                          href={selectedCloud.externalUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={tr('原平台打开')}
                          aria-label={tr('原平台打开')}
                          className={secondaryAction}
                        >
                          <ExternalLink size={16} />
                        </a>
                      )}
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
                  <span>{tr('加载中...')}</span>
                </div>
              ) : cloudRows.length === 0 ? (
                <div className="text-center py-20 text-xs text-[var(--muted-foreground)]">
                  {tr('空歌单')}
                </div>
              ) : (
                <>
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
                        className="h-7 px-3 rounded-full border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--accent)] text-xs text-[var(--foreground)] disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        {cloudTracksLoadingMore && (
                          <Loader2 size={11} className="animate-spin" />
                        )}
                        <span>
                          {cloudTracksLoadingMore ? tr('加载中...') : tr('加载更多')}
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
                  <span>{tr('加载中...')}</span>
                </div>
              ) : cloudPlaylists.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center py-24 gap-2 text-xs text-[var(--muted-foreground)]">
                  <Cloud size={18} className="opacity-35" />
                  <span>{tr('暂无云端歌单')}</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-5 pt-2 pb-10">
                  {cloudPlaylists.map((pl) => {
                    const meta = PROVIDER_UI_META[pl.provider];
                    return (
                      <button
                        key={`${pl.provider}_${pl.id}`}
                        type="button"
                        onClick={() => onSelectCloud(pl)}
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
                              · {trackCount(pl.trackCount)}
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
