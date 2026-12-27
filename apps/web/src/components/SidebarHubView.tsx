import { tr } from '../lib/i18n';
import {
  ArrowRight,
  Command,
  Compass,
  HardDrive,
  Heart,
  History,
  Moon,
  Radio,
  Search,
  Settings,
  SquarePen,
  Sun,
} from 'lucide-react';
import { trackGloss } from '../lib/gloss';
import { SidebarSections, type SidebarSectionsProps } from './SidebarSections';

export type TopCapsuleMode = 'hub' | 'chat' | 'search';

/**
 * Shared workspace mode switcher:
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
  const modes = [
    ['hub', tr('主页')],
    ['chat', tr('聊天')],
    ['search', tr('搜歌')],
  ] as const;

  return (
    <div className="m3-hark-switcher mr-auto p-[2px] rounded-full inline-flex items-center no-drag">
      {modes.map(([mode, label]) => {
        if (!showHubTab && mode === 'hub') return null;
        const active = activeMode === mode;
        return (
          <button
            key={mode}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={active}
            onClick={() => onSelectMode(mode)}
            onPointerMove={active ? trackGloss : undefined}
            className={`h-10 rounded-full text-[15px] font-medium cursor-pointer transition-colors max-[780px]:text-sm ${
              active
                ? 'm3-gloss m3-gloss-tab'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] m3-press'
            }`}
          >
            <span className="grid h-full place-items-center px-5 max-[780px]:px-3.5">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Hark Narrow-Viewport Hub Screen ("主页"):
 * When the window narrows (<= 960px), the left sidebar transforms into this
 * dedicated full-screen Hark surface accessible as the leftmost top capsule tab.
 */
export function SidebarHubView({
  sections,
  onSelectTopMode,
  onNewSearch,
  onOpenRadio,
  onOpenRecommend,
  onOpenLibraryTab,
  onOpenHistory,
  onOpenSettings,
  theme,
  onToggleTheme,
  onOpenPalette,
}: {
  sections: SidebarSectionsProps;
  onSelectTopMode: (mode: TopCapsuleMode) => void;
  onNewSearch: () => void;
  onOpenRadio: () => void;
  onOpenRecommend: () => void;
  onOpenLibraryTab: (sub: 'saved' | 'local') => void;
  onOpenHistory: () => void;
  onOpenSettings: (tab: 'providers' | 'bridge' | 'appearance') => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}) {
  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden bg-transparent">
      <header
        className="relative z-10 m3-workspace-header flex items-center justify-between gap-3 shrink-0 drag-region"
      >
        <div className="flex items-center min-w-0">
          <button
            type="button"
            onClick={onOpenPalette}
            title={tr('全局搜索与命令 (⌘K)')}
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
                  {tr('新会话')}
                </span>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={onOpenRadio}
              className="m3-hark-panel m3-hark-panel-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-2 cursor-pointer m3-press"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[var(--foreground)]/[0.07] flex items-center justify-center shrink-0">
                  <Radio size={15} />
                </span>
                <span className="text-[15px] font-medium text-[var(--foreground)] truncate">
                  {tr('漫游')}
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
                  {tr('推荐')}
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
                <span className="text-[15px] font-medium text-[var(--foreground)] truncate">
                  {tr('收藏')}
                </span>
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
                <span className="text-[15px] font-medium text-[var(--foreground)] truncate">
                  {tr('本地音乐')}
                </span>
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
                  {tr('最近播放')}
                </span>
              </div>
              <ArrowRight size={14} className="text-[var(--muted-foreground)] shrink-0" />
            </button>
          </div>

          <SidebarSections {...sections} compact />

          {/* Bottom Utility Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenSettings('providers')}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings size={13.5} />
                <span>{tr('设置')}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenSettings('bridge')}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Radio size={13.5} />
                <span>{tr('桥接')}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenPalette}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Command size={13.5} />
                <span>{tr('命令')}</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                className="h-9 px-3.5 rounded-full m3-hark-action-btn text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                {theme === 'dark' ? <Sun size={13.5} /> : <Moon size={13.5} />}
                <span>{theme === 'dark' ? tr('晴空') : tr('暮空')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
