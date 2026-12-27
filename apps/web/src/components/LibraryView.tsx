import { tr, trackCount, useLanguage } from '../lib/i18n';
import { useMemo } from 'react';
import {
  FolderSearch,
  HardDrive,
  Heart,
  Loader2,
  PanelLeft,
  Search,
} from 'lucide-react';
import {
  buildCanonicalTrack,
  type CanonicalTrack,
  type LocalTrackRecord,
  type Playlist,
  type SourceVariant,
} from '@m3/shared';
import { HarkTopModeSwitcher, type TopCapsuleMode } from './SidebarHubView';
import { TrackTable, type TrackTableRow } from './TrackTable';

export function LibraryView({
  compactMode = false,
  onSelectTopMode,
  onOpenPalette,
  sidebarOpen,
  onToggleSidebar,
  subTab,
  savedTracks,
  localTracks,
  localVariants,
  playlists,
  scanningLocal,
  scanMessage,
  localFolders = [],
  selectedTrackId,
  savedIds,
  onScanLocal,
  onPickLocalFolders,
  onOpenLocalSettings,
  onRemoveSaved,
  onToggleSave,
  onAddToPlaylist,
  onInspectTrack,
}: {
  compactMode?: boolean;
  onSelectTopMode?: (mode: TopCapsuleMode) => void;
  onOpenPalette?: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  subTab: 'saved' | 'local';
  savedTracks: Array<{ track: CanonicalTrack; savedAt: string }>;
  localTracks: LocalTrackRecord[];
  localVariants: SourceVariant[];
  playlists: Playlist[];
  scanningLocal: boolean;
  scanMessage: string | null;
  localFolders?: string[];
  selectedTrackId?: string;
  savedIds: Set<string>;
  onScanLocal: () => void;
  onPickLocalFolders?: () => void;
  onOpenLocalSettings?: () => void;
  onRemoveSaved: (canonicalId: string) => void;
  onToggleSave: (track: CanonicalTrack) => void;
  onAddToPlaylist: (playlistId: string, track: CanonicalTrack) => void;
  onInspectTrack: (track: CanonicalTrack) => void;
}) {
  const language = useLanguage();
  const savedRows: TrackTableRow[] = useMemo(
    () =>
      savedTracks.map(({ track, savedAt }) => ({
        key: track.canonicalId,
        track,
        metaText: new Date(savedAt).toLocaleDateString(language),
        removeAction: {
          title: tr('移出'),
          onRemove: () => onRemoveSaved(track.canonicalId),
        },
      })),
    [savedTracks, onRemoveSaved, language],
  );

  const localCanonicals = useMemo(
    () => localVariants.map((v) => buildCanonicalTrack([v])),
    [localVariants],
  );

  const localRows: TrackTableRow[] = useMemo(
    () =>
      localTracks.map((rec, idx) => {
        const parts: string[] = [];
        if (rec.codec) parts.push(rec.codec.toUpperCase());
        if (rec.sampleRate) parts.push(`${(rec.sampleRate / 1000).toFixed(1)}k`);
        if (rec.lrcPath) parts.push('LRC');
        return {
          key: rec.id,
          track: localCanonicals[idx],
          preferredProvider: 'local',
          metaText: parts.join(' · ') || undefined,
        };
      }),
    [localTracks, localCanonicals],
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-transparent">
      {/* Borderless T3 Topbar */}
      <header
        className="relative m3-workspace-header flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        <div className="flex items-center gap-2 min-w-0">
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
            onClick={onScanLocal}
            disabled={scanningLocal}
            title={tr('扫描本地目录')}
            className="size-11 rounded-full m3-hark-orb-btn flex items-center justify-center disabled:opacity-45 cursor-pointer no-drag"
          >
            {scanningLocal ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <FolderSearch size={16} />
            )}
          </button>
        </div>
      </header>

      {scanMessage && (
        <div className="px-6 lg:px-8 pb-2">
          <div
            className={`max-w-[var(--workspace-content-max-width)] mx-auto px-3 py-2 rounded-lg text-[11px] font-mono ${
              /不可访问|失败|Unavailable folders|Scan failed/.test(scanMessage)
                ? 'bg-amber-500/12 border border-amber-500/25 text-amber-300'
                : 'bg-[var(--accent)] text-[var(--muted-foreground)]'
            }`}
          >
            {scanMessage}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-3">
        <div className="max-w-[var(--workspace-content-max-width)] mx-auto h-full">
          {((subTab === 'saved' && savedRows.length > 0) ||
            (subTab === 'local' && localRows.length > 0)) && (
            <div className="pb-3 mb-2 flex items-center justify-between border-b border-[var(--border)]/60">
              <h1 className="text-base font-semibold tracking-tight text-[var(--foreground)]">
                {subTab === 'saved' ? tr('收藏') : tr('本地')}
              </h1>
              <span className="text-[11px] font-mono text-[var(--muted-foreground)]">
                {trackCount(subTab === 'saved' ? savedRows.length : localRows.length)}
              </span>
            </div>
          )}
          {subTab === 'saved' &&
            (savedRows.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-xs text-[var(--muted-foreground)] gap-2 py-20">
                <Heart size={18} className="opacity-45" />
                <span>{tr('暂无收藏')}</span>
              </div>
            ) : (
              <div className="m3-hark-panel rounded-[24px] p-2">
                <TrackTable
                  rows={savedRows}
                  selectedTrackId={selectedTrackId}
                  savedIds={savedIds}
                  playlists={playlists}
                  onInspectTrack={onInspectTrack}
                  onToggleSave={onToggleSave}
                  onAddToPlaylist={onAddToPlaylist}
                  queueTracks={savedTracks.map((x) => x.track)}
                />
              </div>
            ))}

          {subTab === 'local' &&
            (localRows.length === 0 ? (
              <div className="m3-hark-panel rounded-[24px] my-8 flex flex-col items-center justify-center text-xs text-[var(--muted-foreground)] gap-3 py-16">
                <HardDrive size={20} className="opacity-45" />
                <span>{tr('暂无本地曲目')}</span>
                {localFolders.length > 0 && (
                  <div className="max-w-md text-center font-mono text-[11px] text-[var(--muted-foreground)]/80 break-all px-4">
                    {tr('目录：')}{localFolders.join(' , ')}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {window.m3Desktop?.pickLocalFolders && onPickLocalFolders && (
                    <button
                      type="button"
                      onClick={onPickLocalFolders}
                      disabled={scanningLocal}
                      className="h-8 px-4 rounded-full m3-hark-cta text-xs font-medium cursor-pointer"
                    >
                      {tr('选择目录')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onScanLocal}
                    disabled={scanningLocal}
                    className="h-8 px-3.5 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                  >
                    {scanningLocal ? tr('扫描中...') : tr('立即扫描')}
                  </button>
                  {onOpenLocalSettings && (
                    <button
                      type="button"
                      onClick={onOpenLocalSettings}
                      className="h-8 px-3.5 rounded-full m3-hark-action-btn text-xs cursor-pointer"
                    >
                      {tr('配置目录')}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="m3-hark-panel rounded-[24px] p-2">
                <TrackTable
                  rows={localRows}
                  selectedTrackId={selectedTrackId}
                  savedIds={savedIds}
                  playlists={playlists}
                  onInspectTrack={onInspectTrack}
                  onToggleSave={onToggleSave}
                  onAddToPlaylist={onAddToPlaylist}
                  queueTracks={localCanonicals}
                />
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
