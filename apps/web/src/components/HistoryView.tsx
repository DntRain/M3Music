import { tr, trackCount, useLanguage } from '../lib/i18n';
import { useMemo } from 'react';
import { History, PanelLeft, RefreshCw, Search } from 'lucide-react';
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
  onRefresh: () => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
}) {
  const language = useLanguage();
  const rows: TrackTableRow[] = useMemo(
    () =>
      items.map((entry) => ({
        key: String(entry.id),
        track: entry.track,
        preferredProvider: entry.provider,
        metaText: new Date(entry.playedAt).toLocaleTimeString(language, {
          hour: '2-digit',
          minute: '2-digit',
        }),
      })),
    [items, language],
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-transparent">
      {/* Borderless T3 Topbar */}
      <header
        className="relative m3-workspace-header m3-header-after-sidebar flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        <div className="flex items-center min-w-0">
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

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            title={tr('刷新')}
            className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-3">
        <div className="max-w-[var(--workspace-content-max-width)] mx-auto h-full">
          {rows.length > 0 && (
            <div className="pb-3 mb-3 flex items-center justify-between border-b border-[var(--border)]">
              <h1 className="text-[22px] font-semibold tracking-tight text-[var(--foreground)]">
                {tr('最近播放')}
              </h1>
              <span className="text-[11.5px] font-mono tabular-nums text-[var(--muted-foreground)]">
                {trackCount(rows.length)}
              </span>
            </div>
          )}
          {rows.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-xs text-[var(--muted-foreground)] gap-2 py-20">
              <History size={18} className="opacity-45" />
              <span>{tr('暂无记录')}</span>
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
