import { tr } from '../lib/i18n';
import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ListMusic,
  MessagesSquare,
  Plus,
  X,
} from 'lucide-react';
import type { CloudPlaylistSummary, CloudPlaylistsResponse, Playlist } from '@m3/shared';
import { PROVIDER_UI_META } from '../lib/api';
import type { SearchSession } from './SourceModelPicker';

export interface SidebarSectionsProps {
  playlistsOpen: boolean;
  onTogglePlaylists: () => void;
  playlists: Playlist[];
  selectedPlaylistId: string | null;
  cloudData: CloudPlaylistsResponse | null;
  cloudLoading: boolean;
  cloudError: string | null;
  onRetryCloud: () => void;
  selectedCloud: CloudPlaylistSummary | null;
  onOpenPlaylist: (id: string) => void;
  onOpenCloudPlaylist: (playlist: CloudPlaylistSummary) => void;
  onCreatePlaylist: (name: string) => Promise<void>;
  sessions: SearchSession[];
  activeSessionId: string | null;
  onSelectSession: (session: SearchSession) => void;
  onDeleteSession: (id: string) => void;
}

function PlaylistRow({
  title, source, count, active, onClick,
}: {
  title: string;
  source?: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={source ? `${title} · ${source}` : title}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`w-full h-9 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
        active
          ? 'text-[var(--foreground)]'
          : 'text-[var(--foreground)]/75 hover:text-[var(--foreground)]'
      }`}
    >
      <span className="truncate">{title}</span>
      {count !== undefined && count > 0 && (
        <span className="text-[length:calc(1em-2px)] tabular-nums opacity-50 shrink-0">{count}</span>
      )}
    </button>
  );
}

export function SidebarSections({
  compact = false,
  playlistsOpen,
  onTogglePlaylists,
  playlists,
  selectedPlaylistId,
  cloudData,
  cloudLoading,
  cloudError,
  onRetryCloud,
  selectedCloud,
  onOpenPlaylist,
  onOpenCloudPlaylist,
  onCreatePlaylist,
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
}: SidebarSectionsProps & { compact?: boolean }) {
  const [sessionsOpen, setSessionsOpen] = useState(false);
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

  const sectionClass = compact
    ? 'm3-hark-panel rounded-[24px] py-4 px-5 text-[14px]'
    : 'mt-0.5 text-base';
  const headingClass = `m3-hark-rail-item flex items-center gap-2 cursor-pointer ${
    compact ? 'h-8 tracking-wide' : 'm3-hark-rail-heading'
  }`;
  const actionClass = compact
    ? ''
    : 'opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 transition-opacity';
  const PlaylistChevron = playlistsOpen ? ChevronDown : ChevronRight;
  const HistoryChevron = sessionsOpen ? ChevronDown : ChevronRight;
  const cloudFailed = cloudError || Object.values(cloudData?.providerStatus ?? {}).some(
    (status) => !status.ok,
  );

  return (
    <>
      <section className={sectionClass}>
        <div className={`group flex items-center ${compact ? 'justify-between' : 'gap-1'}`}>
          <button
            type="button"
            onClick={onTogglePlaylists}
            aria-expanded={playlistsOpen}
            className={headingClass}
          >
            {compact && <ListMusic size={16} strokeWidth={1.85} />}
            {tr('歌单')}
            <PlaylistChevron size={14} className={actionClass} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (!playlistsOpen) onTogglePlaylists();
              setCreatingPlaylist(!playlistsOpen || !creatingPlaylist);
            }}
            title={tr('新建歌单')}
            aria-label={tr('新建歌单')}
            className={compact
              ? 'h-7 px-3 rounded-full m3-hark-action-btn text-[12px] inline-flex items-center gap-1 cursor-pointer'
              : `size-7 inline-flex items-center justify-center rounded-full m3-hark-rail-item hover:bg-[var(--accent)] cursor-pointer ${actionClass} ${playlistsOpen ? 'pointer-coarse:opacity-100' : ''}`}
          >
            <Plus size={15} aria-hidden="true" />
            {compact && tr('新建')}
          </button>
        </div>

        {playlistsOpen && (
          <div className="m3-rounded-text mt-1 space-y-0.5">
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
                  placeholder={tr('歌单名，回车创建...')}
                  className="w-full py-1 bg-transparent border-b border-[var(--foreground)]/25 focus:border-[var(--foreground)]/60 focus:outline-none text-[var(--foreground)] placeholder:text-[var(--foreground)]/35"
                />
              </form>
            )}
            {cloudLoading ? (
              <div role="status" className="py-2 text-[length:calc(1em-1px)] text-[var(--muted-foreground)]">
                {tr('正在加载云端歌单…')}
              </div>
            ) : cloudFailed ? (
              <button
                type="button"
                onClick={onRetryCloud}
                className="py-2 text-[length:calc(1em-1px)] m3-hark-rail-item cursor-pointer"
              >
                {cloudError ? tr('云端歌单加载失败') : tr('部分来源加载失败')}{tr('，重试')}
              </button>
            ) : !cloudData?.playlists.length && (
              <div className="py-2 text-[length:calc(1em-1px)] text-[var(--muted-foreground)]">
                {tr('暂无云端歌单')}
              </div>
            )}
            {cloudData?.playlists.map((pl) => (
              <PlaylistRow
                key={`${pl.provider}:${pl.id}`}
                title={pl.title}
                source={PROVIDER_UI_META[pl.provider]?.name ?? pl.provider}
                count={pl.trackCount}
                active={selectedCloud?.provider === pl.provider && selectedCloud.id === pl.id}
                onClick={() => onOpenCloudPlaylist(pl)}
              />
            ))}
            {playlists.map((pl) => (
              <PlaylistRow
                key={pl.id}
                title={pl.name}
                count={pl.itemCount}
                active={selectedPlaylistId === pl.id}
                onClick={() => onOpenPlaylist(pl.id)}
              />
            ))}
          </div>
        )}
      </section>

      {sessions.length > 0 && (
        <section className={sectionClass}>
          <div className="group">
            <button
              type="button"
              onClick={() => setSessionsOpen((v) => !v)}
              aria-expanded={sessionsOpen}
              className={`w-full ${headingClass}`}
            >
              {compact && <MessagesSquare size={16} strokeWidth={1.85} />}
              {tr('历史会话')}
              <HistoryChevron size={14} className={actionClass} aria-hidden="true" />
            </button>
          </div>
          {sessionsOpen && (
            <div className="m3-rounded-text mt-2 -mx-2.5 space-y-1.5">
              {sessions.map((session) => {
                const active = activeSessionId === session.id;
                const last = session.chatMessages?.at(-1);
                return (
                  <div
                    key={session.id}
                    className={`group flex items-center rounded-[14px] transition-colors ${
                      active
                        ? 'bg-[var(--foreground)]/[0.08] text-[var(--foreground)]'
                        : 'bg-[var(--foreground)]/[0.028] text-[var(--foreground)]/75 hover:bg-[var(--foreground)]/[0.055]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectSession(session)}
                      aria-current={active ? 'page' : undefined}
                      title={session.query}
                      className="flex-1 min-w-0 py-2.5 pl-2.5 rounded-[14px] text-left text-[length:calc(1em-1px)] leading-5 cursor-pointer"
                    >
                      <span className="line-clamp-2 [overflow-wrap:anywhere]">{session.query}</span>
                      {last?.role === 'assistant' && last.text && (
                        <span className="block truncate text-[length:calc(1em-1px)] text-[var(--muted-foreground)]">
                          {last.text}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(session.id)}
                      title={tr('删除会话')}
                      aria-label={tr('删除会话：{0}', session.query)}
                      className="opacity-0 group-hover:opacity-70 focus:opacity-100 hover:opacity-100 p-1.5 mr-1 rounded-full cursor-pointer shrink-0"
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </>
  );
}
