import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Compass,
  FolderSearch,
  HardDrive,
  Heart,
  History,
  Maximize2,
  Moon,
  Pause,
  Play,
  Radio,
  Repeat,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  SquarePen,
  Sun,
} from 'lucide-react';
import { usePlayer } from '../contexts/PlayerContext';
import type { NavTab } from './Sidebar';
import type { SettingsTab } from './SettingsModal';

export function CommandPalette({
  open,
  onClose,
  onSearchQuery,
  onNewSearch,
  onOpenAiChat,
  onSelectTab,
  onOpenCloudPlaylists,
  onOpenLibraryTab,
  onOpenSettings,
  onToggleTheme,
  onScanLocal,
  onOpenNowPlaying,
  theme,
}: {
  open: boolean;
  onClose: () => void;
  onSearchQuery: (q: string) => void;
  onNewSearch: () => void;
  onOpenAiChat: () => void;
  onSelectTab: (tab: NavTab) => void;
  onOpenCloudPlaylists: () => void;
  onOpenLibraryTab: (sub: 'saved' | 'local') => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onToggleTheme: () => void;
  onScanLocal: () => void;
  onOpenNowPlaying?: () => void;
  theme: 'dark' | 'light';
}) {
  const {
    activeTrack,
    isPlaying,
    playMode,
    togglePlay,
    nextTrack,
    prevTrack,
    cyclePlayMode,
  } = usePlayer();

  const PLAY_MODE_LABELS: Record<string, string> = {
    order: tr('顺序播放'),
    'repeat-all': tr('列表循环'),
    'repeat-one': tr('单曲循环'),
    shuffle: tr('随机播放'),
  };
  const [input, setInput] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setInput('');
    setSelectedIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const commands = [
    {
      id: 'nav_new',
      label: tr('新会话'),
      icon: SquarePen,
      run: onNewSearch,
    },
    {
      id: 'nav_ai_chat',
      label: 'AI Chat',
      icon: Sparkles,
      run: onOpenAiChat,
    },
    {
      id: 'nav_radio',
      label: tr('Aoko Radio · 私人漫游'),
      icon: Radio,
      run: () => onSelectTab('radio'),
    },
    {
      id: 'nav_recommend',
      label: tr('推荐'),
      icon: Compass,
      run: () => onSelectTab('recommend'),
    },
    {
      id: 'nav_cloud_playlists',
      label: tr('云端'),
      icon: Cloud,
      run: onOpenCloudPlaylists,
    },
    {
      id: 'nav_saved',
      label: tr('收藏'),
      icon: Heart,
      run: () => onOpenLibraryTab('saved'),
    },
    {
      id: 'nav_local',
      label: tr('本地'),
      icon: HardDrive,
      run: () => onOpenLibraryTab('local'),
    },
    {
      id: 'nav_history',
      label: tr('最近'),
      icon: History,
      run: () => onSelectTab('history'),
    },
    {
      id: 'nav_settings',
      label: tr('设置'),
      icon: Settings,
      run: () => onOpenSettings('providers'),
    },
    {
      id: 'nav_ai_settings',
      label: tr('AI 设置'),
      icon: Sparkles,
      run: () => onOpenSettings('ai'),
    },
    {
      id: 'nav_bridge',
      label: tr('本机桥接'),
      icon: Radio,
      run: () => onOpenSettings('bridge'),
    },
    {
      id: 'act_scan',
      label: tr('扫描'),
      icon: FolderSearch,
      run: () => {
        onScanLocal();
        onOpenLibraryTab('local');
      },
    },
    {
      id: 'act_mode',
      label: tr('播放模式: {0}', PLAY_MODE_LABELS[playMode] ?? playMode),
      icon: Repeat,
      run: cyclePlayMode,
    },
    {
      id: 'act_theme',
      label: theme === 'dark' ? tr('浅色主题') : tr('深色主题'),
      icon: theme === 'dark' ? Sun : Moon,
      run: onToggleTheme,
    },
  ];

  if (activeTrack) {
    commands.unshift(
      ...(onOpenNowPlaying
        ? [
            {
              id: 'act_stage',
              label: 'Now Playing',
              icon: Maximize2,
              run: onOpenNowPlaying,
            },
          ]
        : []),
      {
        id: 'act_play',
        label: `${isPlaying ? tr('暂停') : tr('播放')}: ${activeTrack.title}`,
        icon: isPlaying ? Pause : Play,
        run: togglePlay,
      },
      {
        id: 'act_prev',
        label: tr('上一首'),
        icon: SkipBack,
        run: prevTrack,
      },
      {
        id: 'act_next',
        label: tr('下一首'),
        icon: SkipForward,
        run: nextTrack,
      },
    );
  }

  const trimmed = input.trim();
  const filtered = trimmed
    ? commands.filter((c) =>
        c.label.toLowerCase().includes(trimmed.toLowerCase()),
      )
    : commands;

  const totalItems = (trimmed ? 1 : 0) + filtered.length;
  const activeIdx =
    totalItems > 0 ? Math.min(selectedIndex, totalItems - 1) : 0;

  const runItemAtIndex = (idx: number) => {
    if (trimmed) {
      if (idx === 0) {
        onSearchQuery(trimmed);
        onClose();
        return;
      }
      const cmd = filtered[idx - 1];
      if (cmd) {
        cmd.run();
        onClose();
      }
      return;
    }
    const cmd = filtered[idx];
    if (cmd) {
      cmd.run();
      onClose();
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/38 backdrop-blur-md flex items-start justify-center pt-24 px-4 no-drag"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl m3-modal overflow-hidden"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runItemAtIndex(activeIdx);
          }}
          className="flex items-center gap-2.5 px-4 py-3.5 border-b border-[var(--foreground)]/[0.06]"
        >
          <Search size={14} className="text-[var(--muted-foreground)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && totalItems > 0) {
                e.preventDefault();
                setSelectedIndex((prev) => (prev + 1) % totalItems);
              } else if (e.key === 'ArrowUp' && totalItems > 0) {
                e.preventDefault();
                setSelectedIndex((prev) => (prev - 1 + totalItems) % totalItems);
              }
            }}
            placeholder={tr('搜索歌曲或输入命令...')}
            className="flex-1 bg-transparent text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          <kbd className="px-2 py-0.5 text-[10px] font-mono rounded-full bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)]">
            ESC
          </kbd>
        </form>

        <div className="max-h-72 overflow-y-auto m3-no-scrollbar p-1.5 space-y-0.5">
          {trimmed && (
            <button
              type="button"
              onMouseEnter={() => setSelectedIndex(0)}
              onClick={() => runItemAtIndex(0)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors m3-press ${
                activeIdx === 0
                  ? 'bg-[var(--sidebar-row-selected)] text-[var(--foreground)]'
                  : 'text-[var(--foreground)]/85 hover:bg-[var(--sidebar-row-hover)]'
              }`}
            >
              <Search size={13} className="text-[var(--muted-foreground)]" />
              <span>{tr('搜索 “')}{trimmed}”</span>
            </button>
          )}

          {filtered.map((cmd, i) => {
            const Icon = cmd.icon;
            const itemIndex = trimmed ? i + 1 : i;
            const isActive = activeIdx === itemIndex;
            return (
              <button
                key={cmd.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(itemIndex)}
                onClick={() => runItemAtIndex(itemIndex)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-left cursor-pointer transition-colors m3-press ${
                  isActive
                    ? 'bg-[var(--sidebar-row-selected)] text-[var(--foreground)] font-medium'
                    : 'text-[var(--foreground)]/80 hover:text-[var(--foreground)] hover:bg-[var(--sidebar-row-hover)]'
                }`}
              >
                <Icon size={13} className="text-[var(--muted-foreground)]" />
                <span>{cmd.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
