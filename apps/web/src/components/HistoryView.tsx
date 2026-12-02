import { useMemo } from 'react';
import { History, PanelLeft, PanelRight, RefreshCw, Search } from 'lucide-react';
import type { CanonicalTrack, PlayHistoryEntry, Playlist } from '@m3/shared';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { TrackTable, type TrackTableRow } from './TrackTable';

export function HistoryView({
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  items,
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
  items: PlayHistoryEntry[];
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
  const rows: TrackTableRow[] = useMemo(
    () =>
      items.map((entry) => ({
        key: String(entry.id),
        track: entry.track,
        preferredProvider: entry.provider,
        metaText: new Date(entry.playedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      })),
    [items],
  );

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
        <div className="flex items-center gap-2.5 min-w-0 text-[15px]">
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
          {!compactMode && (
            <span className="font-medium text-[var(--foreground)]">最近播放</span>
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
            title="刷新"
            className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
          >
            <RefreshCw size={15} />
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

      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-3">
        <div className="max-w-[var(--workspace-content-max-width)] mx-auto h-full">
          {rows.length > 0 && (
            <div className="pb-3 mb-3 flex items-center justify-between border-b border-[var(--border)]">
              <h1 className="text-[22px] font-semibold tracking-tight text-[var(--foreground)]">
                最近播放
              </h1>
              <span className="text-[11.5px] font-mono tabular-nums text-[var(--muted-foreground)]">
                {rows.length} 首
              </span>
            </div>
          )}
          {rows.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-xs text-[var(--muted-foreground)] gap-2 py-20">
              <History size={18} className="opacity-45" />
              <span>暂无记录</span>
            </div>
          ) : (
            <div className="m3-hark-panel rounded-[24px] p-2">
              <TrackTable
                rows={rows}
                selectedTrackId={selectedTrackId}
                savedIds={savedIds}
                playlists={playlists}
                onInspectTrack={onInspectTrack}
                onToggleSave={onToggleSave}
                onAddToPlaylist={onAddToPlaylist}
                queueTracks={items.map((x) => x.track)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
