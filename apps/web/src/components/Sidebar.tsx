import { tr } from '../lib/i18n';
import { PanelLeft, SquarePen } from 'lucide-react';
import { trackGloss } from '../lib/gloss';
import type { ProviderPublicState } from '@m3/shared';
import { SidebarSections, type SidebarSectionsProps } from './SidebarSections';

export type NavTab =
  | 'hub'
  | 'discover'
  | 'radio'
  | 'recommend'
  | 'library'
  | 'playlists'
  | 'history';

export function Sidebar({
  open,
  onToggleOpen,
  activeTab,
  librarySubTab,
  onSelectTab,
  sections,
  onNewSearch,
  onRunSearch: _onRunSearch,
  providers: _providers,
  onOpenLibraryTab,
}: {
  open: boolean;
  onToggleOpen: () => void;
  activeTab: NavTab;
  librarySubTab: 'saved' | 'local';
  onSelectTab: (tab: NavTab) => void;
  sections: SidebarSectionsProps;
  onNewSearch: () => void;
  onRunSearch: (query: string) => void;
  providers: ProviderPublicState[];
  onOpenLibraryTab: (sub: 'saved' | 'local') => void;
}) {
  if (!open) return null;

  return (
    <aside
      className="relative z-10 h-full w-[var(--sidebar-width)] shrink-0 m3-sidebar-glass flex flex-col select-none"
    >
      <div className="h-[var(--workspace-topbar-height)] pl-[var(--workspace-edge)] self-start flex items-center gap-2 shrink-0 drag-region">
        <span
          role="img"
          aria-label="Aoko Music"
          title="Aoko Music"
          className="m3-gloss no-drag h-11 w-11 shrink-0 rounded-full text-[14px] font-semibold tracking-tight"
          onPointerMove={trackGloss}
        >
          <span>Aoko</span>
        </span>
        <button
          type="button"
          onClick={onToggleOpen}
          title={tr('收起侧栏 (⌘B)')}
          className="h-11 w-11 rounded-full flex items-center justify-center cursor-pointer no-drag m3-hark-orb-btn"
        >
          <PanelLeft size={16} strokeWidth={1.85} />
        </button>
        <button
          type="button"
          onClick={onNewSearch}
          title={tr('新会话')}
          aria-label={tr('新会话')}
          className="h-11 w-11 rounded-full flex items-center justify-center cursor-pointer no-drag m3-hark-orb-btn"
        >
          <SquarePen size={16} strokeWidth={1.85} />
        </button>
      </div>

      <div className="m3-hark-rail-fade flex min-h-0 flex-1 flex-col justify-center-safe *:shrink-0 overflow-y-auto overscroll-contain pl-6 pr-4 py-4">
        {/* Primary Library Items — pure typography floating directly over sky */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onSelectTab('radio')}
            className={`m3-hark-rail-heading w-full text-left cursor-pointer block truncate ${
              activeTab === 'radio'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            {tr('漫游')}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('recommend')}
            className={`m3-hark-rail-heading w-full text-left cursor-pointer block truncate ${
              activeTab === 'recommend'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            {tr('推荐')}
          </button>

          <button
            type="button"
            onClick={() => onOpenLibraryTab('saved')}
            className={`m3-hark-rail-heading w-full text-left cursor-pointer block truncate ${
              activeTab === 'library' && librarySubTab === 'saved'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            {tr('收藏')}
          </button>

          <button
            type="button"
            onClick={() => onOpenLibraryTab('local')}
            className={`m3-hark-rail-heading w-full text-left cursor-pointer block truncate ${
              activeTab === 'library' && librarySubTab === 'local'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            {tr('本地音乐')}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('history')}
            className={`m3-hark-rail-heading w-full text-left cursor-pointer block truncate ${
              activeTab === 'history'
                ? 'm3-hark-rail-item-active'
                : 'm3-hark-rail-item'
            }`}
          >
            {tr('最近播放')}
          </button>
        </div>

        <SidebarSections {...sections} />
      </div>
    </aside>
  );
}
