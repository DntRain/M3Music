import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Command,
  Moon,
  PanelLeft,
  Plus,
  Radio,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { Playlist, ProviderPublicState } from '@m3/shared';
import type { SearchSession } from './SourceModelPicker';

export type NavTab =
  | 'hub'
  | 'discover'
  | 'recommend'
  | 'library'
  | 'playlists'
  | 'history';

export function Sidebar({
  open,
  width,
  onToggleOpen,
  onResizeWidth,
  onResetWidth,
  activeTab,
  librarySubTab,
  onSelectTab,
  sessions,
  activeSessionId,
  onNewSearch,
  onRunSearch: _onRunSearch,
  onSelectSession,
  onDeleteSession,
  providers: _providers,
  savedCount,
  localCount,
  playlists,
  selectedPlaylistId,
  playlistMode,
  cloudPlaylistCount,
  onOpenLibraryTab,
  onOpenPlaylist,
  onOpenCloudPlaylists,
  onCreatePlaylist,
  onOpenSettings,
  theme,
  onToggleTheme,
  onOpenPalette,
}: {
  open: boolean;
  width: number;
  onToggleOpen: () => void;
  onResizeWidth: (nextWidth: number) => void;
  onResetWidth: () => void;
  activeTab: NavTab;
  librarySubTab: 'saved' | 'local';
  onSelectTab: (tab: NavTab) => void;
  sessions: SearchSession[];
  activeSessionId: string | null;
  onNewSearch: () => void;
  onRunSearch: (query: string) => void;
  onSelectSession: (session: SearchSession) => void;
  onDeleteSession: (id: string) => void;
  providers: ProviderPublicState[];
  savedCount: number;
  localCount: number;
  playlists: Playlist[];
  selectedPlaylistId: string;
  playlistMode: 'local' | 'cloud';
  cloudPlaylistCount?: number;
  onOpenLibraryTab: (sub: 'saved' | 'local') => void;
  onOpenPlaylist: (id: string) => void;
  onOpenCloudPlaylists: () => void;
  onCreatePlaylist: (name: string) => Promise<void>;
  onOpenSettings: (tab: 'providers' | 'bridge' | 'appearance') => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}) {
  const [playlistsOpen, setPlaylistsOpen] = useState(true);
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  if (!open) return null;

  const visibleSessions = sessions;
  const visiblePlaylists = playlists;

  const submitNewPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    await onCreatePlaylist(trimmed);
    setNewPlaylistName('');
    setCreatingPlaylist(false);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.min(340, Math.max(196, startWidth + (ev.clientX - startX)));
      onResizeWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <aside
      style={{ width }}
      className="relative z-20 h-full shrink-0 m3-sidebar-glass flex flex-col select-none"
    >
      {/* Hark Single Top-Left Floating Circular Orb */}
      <div className="h-[var(--workspace-topbar-height)] pl-5 pr-3 flex items-center shrink-0 drag-region">
        <button
          type="button"
          onClick={onToggleOpen}
          title="收起侧栏 (⌘B)"
          className="h-11 w-11 rounded-full flex items-center justify-center cursor-pointer no-drag m3-hark-orb-btn"
        >
          <PanelLeft size={16} strokeWidth={1.85} />
        </button>
      </div>

      {/* Hark Floating Typographic Sky List (No boxes, No borders, No row icons) */}
      <div className="flex-1 overflow-y-auto m3-hark-rail-fade pl-6 pr-4 pt-3 pb-8 min-h-0">
        {/* Top Action — mirrors "New project" at the very top of hark.com/chat */}
        <button
          type="button"
          onClick={onNewSearch}
          className={`w-full h-10 text-left text-[15px] tracking-[-0.01em] cursor-pointer block truncate ${
            activeTab === 'discover' && !activeSessionId
              ? 'm3-hark-rail-item-active'
              : 'm3-hark-rail-item'
          }`}
        >
          新会话
        </button>

        {/* Primary Library Items — pure typography floating directly over sky */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onSelectTab('recommend')}
            className={`w-full h-10 text-left text-[15px] tracking-[-0.01em] cursor-pointer block truncate ${
              activeTab === 'recommend'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            推荐
          </button>

          <button
            type="button"
            onClick={() => onOpenLibraryTab('saved')}
            className={`w-full h-10 flex items-center justify-between gap-2 text-left text-[15px] tracking-[-0.01em] cursor-pointer ${
              activeTab === 'library' && librarySubTab === 'saved'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            <span className="truncate">收藏</span>
            {savedCount > 0 && (
              <span className="text-[12px] font-mono tabular-nums opacity-55 shrink-0">
                {savedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenLibraryTab('local')}
            className={`w-full h-10 flex items-center justify-between gap-2 text-left text-[15px] tracking-[-0.01em] cursor-pointer ${
              activeTab === 'library' && librarySubTab === 'local'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            <span className="truncate">本地音乐</span>
            {localCount > 0 && (
              <span className="text-[12px] font-mono tabular-nums opacity-55 shrink-0">
                {localCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('history')}
            className={`w-full h-10 text-left text-[15px] tracking-[-0.01em] cursor-pointer block truncate ${
              activeTab === 'history'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            最近播放
          </button>

          <button
            type="button"
            onClick={onOpenCloudPlaylists}
            className={`w-full h-10 flex items-center justify-between gap-2 text-left text-[15px] tracking-[-0.01em] cursor-pointer ${
              activeTab === 'playlists' && playlistMode === 'cloud'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            <span className="truncate">云端歌单</span>
            {cloudPlaylistCount !== undefined && cloudPlaylistCount > 0 && (
              <span className="text-[12px] font-mono tabular-nums opacity-55 shrink-0">
                {cloudPlaylistCount}
              </span>
            )}
          </button>
        </div>

        {/* Playlists Section — subtle hairline + collapsible header like Hark */}
        <div className="mt-4 pt-4 border-t border-[var(--foreground)]/[0.08]">
          <div className="group h-8 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setPlaylistsOpen((v) => !v)}
              className="flex items-center gap-1.5 text-[13px] m3-hark-rail-item cursor-pointer"
            >
              <span>歌单</span>
              {playlistsOpen ? (
                <ChevronDown size={13} className="opacity-70" />
              ) : (
                <ChevronRight size={13} className="opacity-70" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setPlaylistsOpen(true);
                setCreatingPlaylist((v) => !v);
              }}
              title="新建歌单"
              className="p-1 rounded-full m3-hark-rail-item opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
            >
              <Plus size={13} />
            </button>
          </div>

          {playlistsOpen && (
            <div className="space-y-0.5 mt-0.5">
              {creatingPlaylist && (
                <form onSubmit={submitNewPlaylist} className="py-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setCreatingPlaylist(false);
                        setNewPlaylistName('');
                      }
                    }}
                    placeholder="歌单名，回车创建..."
                    className="w-full py-1 bg-transparent border-b border-[var(--foreground)]/25 focus:border-[var(--foreground)]/60 focus:outline-none text-[14px] text-[var(--foreground)] placeholder:text-[var(--foreground)]/35"
                  />
                </form>
              )}

              {visiblePlaylists.map((pl) => {
                const active =
                  activeTab === 'playlists' &&
                  playlistMode === 'local' &&
                  selectedPlaylistId === pl.id;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => onOpenPlaylist(pl.id)}
                    className={`w-full h-9.5 flex items-center justify-between gap-2 text-left text-[15px] tracking-[-0.01em] cursor-pointer ${
                      active ? 'm3-hark-rail-item-active' : 'm3-hark-rail-item'
                    }`}
                  >
                    <span className="truncate">{pl.name}</span>
                    {pl.itemCount > 0 && (
                      <span className="text-[12px] font-mono tabular-nums opacity-50 shrink-0">
                        {pl.itemCount}
                      </span>
                    )}
                  </button>
                );
              })}

              {visiblePlaylists.length === 0 && !creatingPlaylist && (
                <button
                  type="button"
                  onClick={() => setCreatingPlaylist(true)}
                  className="w-full h-9 text-left text-[14px] m3-hark-rail-item cursor-pointer"
                >
                  + 新建歌单
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sessions Section — mirrors Hark's bottom collapsible "Archived Projects ⌄" */}
        {visibleSessions.length > 0 && (
          <div className="mt-4 pt-4 border-t border-[var(--foreground)]/[0.08]">
            <button
              type="button"
              onClick={() => setSessionsOpen((v) => !v)}
              className="h-8 flex items-center gap-1.5 text-[13px] m3-hark-rail-item cursor-pointer"
            >
              <span>历史会话</span>
              {sessionsOpen ? (
                <ChevronDown size={13} className="opacity-70" />
              ) : (
                <ChevronRight size={13} className="opacity-70" />
              )}
            </button>

            {sessionsOpen && (
              <div className="space-y-0.5 mt-0.5">
                {visibleSessions.map((s) => {
                  const active =
                    activeTab === 'discover' && activeSessionId === s.id;
                  return (
                    <div
                      key={s.id}
                      onClick={() => onSelectSession(s)}
                      className={`group h-9.5 flex items-center justify-between gap-2 text-[14.5px] tracking-[-0.01em] cursor-pointer ${
                        active ? 'm3-hark-rail-item-active' : 'm3-hark-rail-item'
                      }`}
                    >
                      <span className="truncate flex-1 min-w-0">{s.query}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(s.id);
                        }}
                        title="删除会话"
                        className="opacity-0 group-hover:opacity-70 hover:!opacity-100 p-1 cursor-pointer shrink-0 transition-opacity"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Whisper-Quiet Bottom Utility Controls Floating on Sky (No heavy footer border) */}
      <div className="pl-6 pr-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onOpenSettings('providers')}
            title="设置"
            className="text-[13px] m3-hark-rail-item flex items-center gap-1.5 cursor-pointer"
          >
            <Settings size={13.5} />
            <span>设置</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSettings('bridge')}
            title="本机桥接"
            className="p-1 m3-hark-rail-item cursor-pointer"
          >
            <Radio size={13.5} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenPalette}
            title="命令面板 (⌘K)"
            className="p-1 m3-hark-rail-item cursor-pointer"
          >
            <Command size={13.5} />
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            title={theme === 'dark' ? '切换晴空浅色' : '切换暮空深色'}
            className="p-1 m3-hark-rail-item cursor-pointer"
          >
            {theme === 'dark' ? <Sun size={13.5} /> : <Moon size={13.5} />}
          </button>
        </div>
      </div>

      {/* Invisible Edge Resize Handle */}
      <div
        onPointerDown={startResize}
        onDoubleClick={onResetWidth}
        className="absolute inset-y-0 -right-0.5 w-1 cursor-col-resize hover:bg-[var(--foreground)]/15 transition-colors"
      />
    </aside>
  );
}
