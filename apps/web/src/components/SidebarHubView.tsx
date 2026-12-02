import { useState } from 'react';
import {
  ArrowRight,
  Cloud,
  Command,
  Compass,
  HardDrive,
  Heart,
  History,
  ListMusic,
  Moon,
  Plus,
  Radio,
  Search,
  Settings,
  SquarePen,
  Sun,
  X,
} from 'lucide-react';
import type { Playlist } from '@m3/shared';
import type { SearchSession } from './SourceModelPicker';

export type TopCapsuleMode = 'hub' | 'chat' | 'search';

/**
 * Shared Hark Top-Center Floating Pill Switcher:
 * - Wide viewport: 2 options (聊天 | 搜歌)
 * - Compact viewport (<= 960px): 3 options (主页 | 聊天 | 搜歌) where 主页 hosts the sidebar hub
 */
export function HarkTopModeSwitcher({
  showHubTab,
  activeMode,
  onSelectMode,
}: {
  showHubTab: boolean;
  activeMode: TopCapsuleMode;
  onSelectMode: (mode: TopCapsuleMode) => void;
}) {
  return (
    <div className="absolute left-1/2 -translate-x-1/2 m3-hark-switcher p-[2px] rounded-full inline-flex items-center no-drag">
      {showHubTab && (
        <button
          type="button"
          onClick={() => onSelectMode('hub')}
          className={`m3-hark-switcher-tab h-[42px] px-5 rounded-full text-[15px] font-medium inline-flex items-center cursor-pointer m3-press transition-colors ${
            activeMode === 'hub'
              ? 'm3-hark-tab-active'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          <span>主页</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => onSelectMode('chat')}
        className={`m3-hark-switcher-tab h-[42px] px-5 rounded-full text-[15px] font-medium inline-flex items-center cursor-pointer m3-press transition-colors ${
          activeMode === 'chat'
            ? 'm3-hark-tab-active'
            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
        }`}
      >
        <span>聊天</span>
      </button>

      <button
        type="button"
        onClick={() => onSelectMode('search')}
        className={`m3-hark-switcher-tab h-[42px] px-5 rounded-full text-[15px] font-medium inline-flex items-center cursor-pointer m3-press transition-colors ${
          activeMode === 'search'
            ? 'm3-hark-tab-active'
            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
        }`}
      >
        <span>搜歌</span>
      </button>
    </div>
  );
}

/**
 * Hark Narrow-Viewport Hub Screen ("主页"):
 * When the window narrows (<= 960px), the left sidebar transforms into this
 * dedicated full-screen Hark surface accessible as the leftmost top capsule tab.
 */
export function SidebarHubView({
  sessions,
  activeSessionId,
  savedCount,
  localCount,
  playlists,
  cloudPlaylistCount,
  inspectorOpen,
  onToggleInspector: _onToggleInspector,
  onSelectTopMode,
  onNewSearch,
  onSelectSession,
  onDeleteSession,
  onOpenRecommend,
  onOpenLibraryTab,
  onOpenHistory,
  onOpenPlaylist,
  onOpenCloudPlaylists,
  onCreatePlaylist,
  onOpenSettings,
  theme,
  onToggleTheme,
  onOpenPalette,
}: {
  sessions: SearchSession[];
  activeSessionId: string | null;
  savedCount: number;
  localCount: number;
  playlists: Playlist[];
  cloudPlaylistCount?: number;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onSelectTopMode: (mode: TopCapsuleMode) => void;
  onNewSearch: () => void;
  onSelectSession: (session: SearchSession) => void;
  onDeleteSession: (id: string) => void;
  onOpenRecommend: () => void;
  onOpenLibraryTab: (sub: 'saved' | 'local') => void;
  onOpenHistory: () => void;
  onOpenPlaylist: (id: string) => void;
  onOpenCloudPlaylists: () => void;
  onCreatePlaylist: (name: string) => Promise<void>;
  onOpenSettings: (tab: 'providers' | 'bridge' | 'appearance') => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}) {
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const submitNewPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    await onCreatePlaylist(trimmed);
    setNewPlaylistName('');
    setCreatingPlaylist(false);
  };

  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden bg-transparent">
      {/* Hark 3-Option Centered Topbar (Top-Left Search Orb · Center 主页|聊天|搜歌 · Top-Right Inspector+Power) */}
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
        <div className="flex items-center min-w-0">
          <button
            type="button"
            onClick={onOpenPalette}
            title="全局搜索与命令 (⌘K)"
            className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer no-drag"
          >
            <Search size={16} strokeWidth={1.85} />
          </button>
        </div>

        <HarkTopModeSwitcher
          showHubTab
          activeMode="hub"
          onSelectMode={onSelectTopMode}
        />

        <div className="min-w-0 shrink-0" />
      </header>

      {/* Scrollable Centered Hark Hub Canvas */}
      <div className="flex-1 overflow-y-auto m3-no-scrollbar pt-3 pb-10">
        <div className="m3-hark-stream-shell space-y-4 m3-stage-enter">
          {/* Primary Navigation Grid (Hark 24px frosted widget tiles) */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onNewSearch}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <SquarePen size={15} />
                </span>
                <span className="text-[15px] font-medium text-[var(--foreground)] truncate">
                  新会话
                </span>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={onOpenRecommend}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <Compass size={15} />
                </span>
                <span className="text-[15px] font-medium text-[var(--foreground)] truncate">
                  推荐
                </span>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onOpenLibraryTab('saved')}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <Heart size={15} />
                </span>
                <div className="min-w-0">
                  <div className="text-[15px] font-medium text-[var(--foreground)] truncate">
                    收藏
                  </div>
                  {savedCount > 0 && (
                    <div className="text-[11.5px] font-mono tabular-nums text-[var(--muted-foreground)]">
                      {savedCount} 首
                    </div>
                  )}
                </div>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onOpenLibraryTab('local')}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <HardDrive size={15} />
                </span>
                <div className="min-w-0">
                  <div className="text-[15px] font-medium text-[var(--foreground)] truncate">
                    本地音乐
                  </div>
                  {localCount > 0 && (
                    <div className="text-[11.5px] font-mono tabular-nums text-[var(--muted-foreground)]">
                      {localCount} 首
                    </div>
                  )}
                </div>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={onOpenHistory}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <History size={15} />
                </span>
                <span className="text-[15px] font-medium text-[var(--foreground)] truncate">
                  最近播放
                </span>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={onOpenCloudPlaylists}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <Cloud size={15} />
                </span>
                <div className="min-w-0">
                  <div className="text-[15px] font-medium text-[var(--foreground)] truncate">
                    云端歌单
                  </div>
                  {cloudPlaylistCount !== undefined && cloudPlaylistCount > 0 && (
                    <div className="text-[11.5px] font-mono tabular-nums text-[var(--muted-foreground)]">
                      {cloudPlaylistCount} 个
                    </div>
                  )}
                </div>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>
          </div>

          {/* Local Playlists Card */}
          <section className="m3-hark-panel rounded-[24px] p-4 space-y-2">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--muted-foreground)]">
                <ListMusic size={14} />
                <span>歌单</span>
              </div>
              <button
                type="button"
                onClick={() => setCreatingPlaylist((v) => !v)}
                className="h-7 px-3 rounded-full m3-hark-action-btn text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} />
                <span>新建</span>
              </button>
            </div>

            {creatingPlaylist && (
              <form onSubmit={submitNewPlaylist} className="px-1 pt-1">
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
                  placeholder="输入歌单名，回车创建..."
                  className="w-full h-10 px-3.5 rounded-[16px] bg-[var(--foreground)]/[0.06] text-[14px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                />
              </form>
            )}

            {playlists.length > 0 ? (
              <div className="space-y-0.5">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => onOpenPlaylist(pl.id)}
                    className="w-full h-10 px-2.5 rounded-[14px] flex items-center justify-between gap-2 text-left text-[14.5px] text-[var(--foreground)]/88 hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
                  >
                    <span className="truncate">{pl.name}</span>
                    <span className="text-[12px] font-mono tabular-nums text-[var(--muted-foreground)] shrink-0">
                      {pl.itemCount}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              !creatingPlaylist && (
                <div className="px-2 py-3 text-[13px] text-[var(--muted-foreground)]">
                  暂无自建歌单
                </div>
              )
            )}
          </section>

          {/* Recent Sessions Card */}
          {sessions.length > 0 && (
            <section className="m3-hark-panel rounded-[24px] p-4 space-y-2">
              <div className="px-1 text-[13px] font-medium text-[var(--muted-foreground)]">
                历史会话
              </div>
              <div className="space-y-0.5">
                {sessions.map((s) => {
                  const active = activeSessionId === s.id;
                  return (
                    <div
                      key={s.id}
                      onClick={() => onSelectSession(s)}
                      className={`group h-10 px-2.5 rounded-[14px] flex items-center justify-between gap-2 text-[14.5px] cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--foreground)] font-medium'
                          : 'text-[var(--foreground)]/82 hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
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
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Bottom Utility Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenSettings('providers')}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings size={13.5} />
                <span>设置</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenSettings('bridge')}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Radio size={13.5} />
                <span>桥接</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenPalette}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Command size={13.5} />
                <span>命令</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                {theme === 'dark' ? <Sun size={13.5} /> : <Moon size={13.5} />}
                <span>{theme === 'dark' ? '晴空' : '暮空'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
