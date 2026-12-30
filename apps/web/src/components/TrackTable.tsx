import { tr } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Heart, ListEnd, ListPlus, Pause, Play, Trash2 } from 'lucide-react';
import type {
  CanonicalTrack,
  Playlist,
  ProviderId,
  SourceVariant,
  TrackVersionTag,
} from '@m3/shared';
import { usePlayer } from '../contexts/PlayerContext';
import { CoverArt } from './CoverArt';
import { ExpandableTrackRow } from './ExpandableTrackRow';

export const VERSION_LABELS: Record<TrackVersionTag, string> = {
  live: 'Live',
  instrumental: '伴奏',
  remix: 'Remix',
  cover: '翻唱',
  acoustic: 'Acoustic',
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function HighlightText({
  text,
  query,
}: {
  text: string;
  query?: string;
}) {
  const regex = useMemo(() => {
    if (!query?.trim()) return null;
    const raw = query.trim();
    if (/^https?:\/\//i.test(raw)) return null;
    const tokens = Array.from(
      new Set(
        raw
          .split(/[\s\-_/·・.,，。()（）【】[\]《》]+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 1),
      ),
    ).sort((a, b) => b.length - a.length);
    if (tokens.length === 0) return null;
    return new RegExp(`(${tokens.slice(0, 6).map(escapeRegExp).join('|')})`, 'gi');
  }, [query]);

  if (!regex || !text) return <>{text}</>;
  const parts = text.split(regex);
  if (parts.length <= 1) return <>{text}</>;

  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="m3-highlight">
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

export interface TrackTableRow {
  key: string;
  track: CanonicalTrack;
  rank?: number;
  variant?: SourceVariant;
  preferredProvider?: ProviderId;
  metaText?: string;
  detailText?: string;
  removeAction?: {
    title: string;
    onRemove: () => void;
  };
}

export function TrackTable({
  rows,
  selectedTrackId,
  focusedTrackId,
  highlightQuery,
  savedIds,
  playlists,
  metaColumnLabel,
  onInspectTrack,
  onToggleSave,
  onAddToPlaylist,
  queueTracks,
}: {
  rows: TrackTableRow[];
  selectedTrackId?: string;
  focusedTrackId?: string;
  highlightQuery?: string;
  savedIds: Set<string>;
  playlists?: Playlist[];
  metaColumnLabel?: string;
  onInspectTrack: (track: CanonicalTrack) => void;
  onToggleSave?: (track: CanonicalTrack) => void;
  onAddToPlaylist?: (playlistId: string, track: CanonicalTrack) => void;
  queueTracks?: CanonicalTrack[];
}) {
  const { activeTrack, activeVariant, isPlaying, playTrack, togglePlay, playNextTrack } =
    usePlayer();
  const [playlistMenuKey, setPlaylistMenuKey] = useState<string | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (!focusedTrackId) return;
    const el = rowRefs.current.get(focusedTrackId);
    el?.scrollIntoView({ block: 'nearest' });
  }, [focusedTrackId]);

  useEffect(() => {
    if (!playlistMenuKey) return;
    const close = () => setPlaylistMenuKey(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [playlistMenuKey]);

  return (
    <div className="w-full divide-y divide-[var(--border-strong)]">
      {rows.map((row) => {
        const { track, variant } = row;
        const display = variant ?? track;
        const preferredProvider = variant?.provider ?? row.preferredProvider;
        const isSelected = selectedTrackId === track.canonicalId;
        const isFocused = focusedTrackId === track.canonicalId;
        const isCurrent =
          activeTrack?.canonicalId === track.canonicalId &&
          (!variant ||
            (activeVariant?.provider === variant.provider &&
              activeVariant.providerTrackId === variant.providerTrackId));
        const isSaved = savedIds.has(track.canonicalId);

        return (
          <ExpandableTrackRow
            key={row.key}
            track={track}
            variant={variant}
            preferredProvider={preferredProvider}
            metaLabel={metaColumnLabel}
            metaText={row.detailText ?? row.metaText}
            ref={(el) => {
              if (el) rowRefs.current.set(track.canonicalId, el);
              else rowRefs.current.delete(track.canonicalId);
            }}
            onClick={() => onInspectTrack(track)}
            onDoubleClick={() => {
              playTrack(track, preferredProvider, queueTracks);
              onInspectTrack(track);
            }}
            className={`group min-h-14 flex-wrap px-1 @min-[420px]:px-2 py-2 rounded-xl flex items-center gap-1.5 @min-[420px]:gap-3 cursor-pointer transition-colors ${
              isFocused
                ? 'ring-1 ring-[var(--primary)]/55 bg-[var(--sidebar-row-hover)]'
                : isSelected && !isCurrent
                  ? 'm3-row-selected'
                  : 'hover:bg-[var(--sidebar-row-hover)]'
            }`}
          >
            {row.rank != null && (
              <span className="w-5 shrink-0 text-center font-mono text-xs tabular-nums text-[var(--muted-foreground)]">
                {row.rank}
              </span>
            )}
            {/* Cover + Hover Play / Equalizer Overlay */}
            <div className="relative size-10 @min-[420px]:group-data-[expanded=true]:size-14 shrink-0">
              <CoverArt
                src={display.coverUrl || track.coverUrl}
                alt={display.title}
                className="size-full rounded-xl"
                iconSize={16}
              />
              <button
                type="button"
                aria-label={isCurrent && isPlaying ? tr('暂停') : tr('播放')}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isCurrent) {
                    togglePlay();
                  } else {
                    playTrack(track, preferredProvider, queueTracks);
                    onInspectTrack(track);
                  }
                }}
                className={`absolute inset-0 rounded-xl flex items-center justify-center text-white transition-opacity cursor-pointer ${
                  isCurrent && isPlaying
                    ? 'opacity-100 bg-black/45 group-hover:bg-black/55'
                    : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 bg-black/55'
                }`}
              >
                {isCurrent && isPlaying ? (
                  <>
                    <span className="m3-eq group-hover:hidden" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    <Pause
                      size={14}
                      fill="currentColor"
                      className="hidden group-hover:block"
                    />
                  </>
                ) : (
                  <Play size={14} fill="currentColor" className="ml-0.5" />
                )}
              </button>
            </div>

            {/* Title + Artist/Album */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0 group-data-[expanded=true]:flex-wrap">
                <div
                  className={`text-[13.5px] group-data-[expanded=true]:text-[15px] font-medium m3-track-text leading-snug ${
                    isCurrent
                      ? 'text-[var(--primary)]'
                      : 'text-[var(--foreground)]'
                  }`}
                >
                  <HighlightText text={display.title} query={highlightQuery} />
                </div>
                {display.versionTag && (
                  <span className="@max-[360px]:group-data-[expanded=false]:hidden shrink-0 px-1.5 py-[1px] rounded bg-[var(--accent)] border border-[var(--border)] text-[9.5px] font-mono text-[var(--muted-foreground)] leading-tight">
                    {tr(VERSION_LABELS[display.versionTag])}
                  </span>
                )}
              </div>
              <div className="text-[12px] text-[var(--muted-foreground)] m3-track-text leading-snug mt-0.5">
                <HighlightText
                  text={display.artists.join(' / ')}
                  query={highlightQuery}
                />
                {display.album && (
                  <span className="group-data-[expanded=true]:hidden"> · {display.album}</span>
                )}
              </div>
            </div>

            {row.metaText && (
              <span className="hidden @min-[620px]:inline group-data-[expanded=true]:hidden text-[11px] font-mono text-[var(--muted-foreground)] max-w-[120px] truncate">
                {row.metaText}
              </span>
            )}

            {variant ? (
              variant.externalUrl && (
                <a
                  href={variant.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={tr('外部打开')}
                  onClick={(e) => e.stopPropagation()}
                  className="p-1.5 rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-opacity"
                >
                  <ExternalLink size={12} />
                </a>
              )
            ) : (
              <div
                className="m3-track-actions flex items-center gap-1"
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playNextTrack(track);
                  }}
                  title={tr('下一首播放')}
                  className={`p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] transition-opacity cursor-pointer ${
                    isSelected
                      ? 'opacity-100'
                      : 'm3-track-action'
                  }`}
                >
                  <ListEnd size={13} />
                </button>

                {onToggleSave && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(track);
                    }}
                    title={isSaved ? tr('取消收藏') : tr('收藏')}
                    className={`m3-track-favorite p-1.5 rounded-md transition-opacity cursor-pointer ${
                      isSaved
                        ? 'opacity-100 text-[var(--primary)]'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                    } ${isSelected || isSaved ? '' : 'm3-track-action'}`}
                  >
                    <Heart
                      size={13}
                      fill={isSaved ? 'currentColor' : 'none'}
                    />
                  </button>
                )}

                {playlists && onAddToPlaylist && (
                  <div
                    className="relative"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPlaylistMenuKey(
                          playlistMenuKey === row.key ? null : row.key,
                        );
                      }}
                      title={tr('添加到歌单')}
                      className={`p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] transition-opacity cursor-pointer ${
                        isSelected || playlistMenuKey === row.key
                          ? 'opacity-100'
                          : 'm3-track-action'
                      }`}
                    >
                      <ListPlus size={13} />
                    </button>

                    {playlistMenuKey === row.key && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-7 z-30 w-40 rounded-lg m3-popover p-1 space-y-0.5"
                      >
                        {playlists.length === 0 ? (
                          <div className="px-2 py-1.5 text-xs text-[var(--muted-foreground)]">
                            {tr('暂无歌单')}
                          </div>
                        ) : (
                          playlists.map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => {
                                onAddToPlaylist(pl.id, track);
                                setPlaylistMenuKey(null);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded text-xs text-[var(--foreground)] hover:bg-[var(--accent)] truncate cursor-pointer"
                            >
                              {pl.name}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                {row.removeAction && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      row.removeAction!.onRemove();
                    }}
                    title={row.removeAction.title}
                    className={`p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-rose-400 hover:bg-[var(--accent)] transition-opacity cursor-pointer ${
                      isSelected
                        ? 'opacity-100'
                        : 'm3-track-action'
                    }`}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            )}
          </ExpandableTrackRow>
        );
      })}
    </div>
  );
}
