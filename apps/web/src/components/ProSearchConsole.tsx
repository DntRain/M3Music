import { tr, useLanguage } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Crosshair,
  Disc3,
  HardDrive,
  Link2,
  Loader2,
  Music2,
  Radio,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import {
  detectMusicUrl,
  normalizeTrackText,
  type CanonicalTrack,
  type ProviderId,
  type ProviderPublicState,
  type SearchSuggestItem,
} from '@m3/shared';
import { PROVIDER_UI_META, api } from '../lib/api';
import {
  SOURCE_PRESETS,
  buildSourcePreset,
  detectActivePreset,
  type SearchSession,
  type SourceSelection,
} from './SourceModelPicker';

export type ProVersionFilter =
  | 'all'
  | 'original'
  | 'live'
  | 'instrumental'
  | 'remix'
  | 'cover'
  | 'acoustic';

export interface ProSearchFields {
  title: string;
  artist: string;
  album: string;
  version: ProVersionFilter;
  strictMatch: boolean;
}

export const EMPTY_PRO_SEARCH_FIELDS: ProSearchFields = {
  title: '',
  artist: '',
  album: '',
  version: 'all',
  strictMatch: false,
};

const VERSION_OPTIONS: Array<{ id: ProVersionFilter; label: string }> = [
  { id: 'all', label: '全部版本' },
  { id: 'original', label: '原版' },
  { id: 'live', label: 'Live' },
  { id: 'instrumental', label: '伴奏' },
  { id: 'remix', label: 'Remix' },
  { id: 'cover', label: '翻唱' },
  { id: 'acoustic', label: 'Acoustic' },
];

export function buildStructuredSearchQuery(fields: ProSearchFields): string {
  const title = fields.title.trim();
  if (title && detectMusicUrl(title)) {
    return title;
  }
  const parts = [title, fields.artist.trim(), fields.album.trim()].filter(
    Boolean,
  );
  if (
    fields.version !== 'all' &&
    fields.version !== 'original' &&
    parts.length > 0
  ) {
    const versionHint: Record<string, string> = {
      live: 'Live',
      instrumental: tr('伴奏'),
      remix: 'Remix',
      cover: tr('翻唱'),
      acoustic: 'Acoustic',
    };
    const hint = versionHint[fields.version];
    if (
      hint &&
      !parts.join(' ').toLowerCase().includes(hint.toLowerCase())
    ) {
      parts.push(hint);
    }
  }
  return parts.join(' ');
}

type OpenPopover = null | 'source' | 'album' | 'version' | 'history';

export function ProSearchConsole({
  mode,
  fields,
  onFieldsChange,
  onSubmit,
  onReset,
  loading,
  selection,
  onSelectionChange,
  enrichMode,
  onEnrichModeChange,
  providers,
  onOpenSettings,
  titleInputRef,
  recentSessions = [],
  onDeleteRecentSession,
  onPlayLocalTrack,
}: {
  mode: 'hero' | 'docked';
  fields: ProSearchFields;
  onFieldsChange: (next: ProSearchFields) => void;
  onSubmit: (nextFields?: ProSearchFields) => void;
  onReset: () => void;
  loading: boolean;
  selection: SourceSelection;
  onSelectionChange: (next: SourceSelection) => void;
  enrichMode: 'all' | 'source-only';
  onEnrichModeChange: (next: 'all' | 'source-only') => void;
  providers: ProviderPublicState[];
  onOpenSettings: () => void;
  titleInputRef?: React.RefObject<HTMLInputElement | null>;
  recentSessions?: SearchSession[];
  onDeleteRecentSession?: (id: string) => void;
  onPlayLocalTrack?: (track: CanonicalTrack) => void;
}) {
  const rootRef = useRef<HTMLFormElement | null>(null);
  const [titleFocused, setTitleFocused] = useState(false);
  const [suggestItems, setSuggestItems] = useState<SearchSuggestItem[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [openPop, setOpenPop] = useState<OpenPopover>(null);

  const detectedUrl = useMemo(
    () => detectMusicUrl(fields.title),
    [fields.title],
  );
  const activePreset = useMemo(
    () => detectActivePreset(selection, providers),
    [selection, providers],
  );

  const searchableProviders = useMemo(
    () =>
      providers.filter(
        (p) => p.manifest.capabilities.includes('search') && p.enabled,
      ),
    [providers],
  );

  const recentSearchChips = useMemo(() => {
    const out: SearchSession[] = [];
    const seen = new Set<string>();
    for (const s of recentSessions) {
      if (s.kind === 'chat') continue;
      const key = normalizeTrackText(s.query) || s.query.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= 8) break;
    }
    return out;
  }, [recentSessions]);

  const canSubmit = Boolean(
    fields.title.trim() || fields.artist.trim() || fields.album.trim(),
  );
  const hasAnyField = Boolean(
    fields.title.trim() ||
      fields.artist.trim() ||
      fields.album.trim() ||
      fields.version !== 'all' ||
      fields.strictMatch,
  );

  const language = useLanguage();
  const sourceSummaryLabel = useMemo(() => {
    if (activePreset === 'all') {
      return tr('全部音源 · {0} 源', selection.providers.length);
    }
    if (activePreset === 'cn') return tr('国内音源');
    if (activePreset === 'global') return tr('海外音源');
    if (activePreset === 'local') return tr('本地曲库');
    const names = selection.providers.map(
      (id) => PROVIDER_UI_META[id]?.name ?? id,
    );
    if (names.length <= 2) return names.join(' · ');
    return `${names.slice(0, 2).join(' · ')} +${names.length - 2}`;
  }, [activePreset, selection.providers, language]);

  const activeVersionLabel =
    tr(VERSION_OPTIONS.find((v) => v.id === fields.version)?.label ?? '全部版本');

  // Live suggestions while typing in Row 1 (歌名)
  useEffect(() => {
    const trimmed = fields.title.trim();
    if (!titleFocused || !trimmed || detectedUrl) {
      setSuggestItems([]);
      setSuggestLoading(false);
      setActiveIdx(-1);
      return;
    }

    const controller = new AbortController();
    setSuggestLoading(true);
    const timer = window.setTimeout(() => {
      void api
        .searchSuggest(trimmed, selection.providers, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setSuggestItems(res.items);
            setActiveIdx(-1);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestItems([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSuggestLoading(false);
          }
        });
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [fields.title, titleFocused, detectedUrl, selection.providers]);

  // Dismiss popovers & autocomplete on outside click / Escape
  useEffect(() => {
    if (!titleFocused && !openPop) return;
    const onDocDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setTitleFocused(false);
        setOpenPop(null);
        setActiveIdx(-1);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenPop(null);
        setTitleFocused(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [titleFocused, openPop]);

  const mergedSuggestions = useMemo(() => {
    const trimmed = fields.title.trim();
    if (!trimmed) return [];
    const norm = normalizeTrackText(trimmed) || trimmed.toLowerCase();
    const out: Array<{
      kind: 'history' | 'local' | 'remote';
      text: string;
      subtitle?: string;
      provider?: ProviderId;
      localTrack?: CanonicalTrack;
    }> = [];
    const seen = new Set<string>();

    for (const s of recentSessions) {
      if (s.kind === 'chat') continue;
      const key = normalizeTrackText(s.query) || s.query.toLowerCase();
      if (!key || seen.has(key)) continue;
      if (key.includes(norm) && key !== norm) {
        seen.add(key);
        out.push({ kind: 'history', text: s.query });
        if (out.length >= 2) break;
      }
    }

    for (const item of suggestItems) {
      const key = `${item.kind}:${normalizeTrackText(item.text) || item.text.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        kind: item.kind === 'local' ? 'local' : 'remote',
        text: item.text,
        subtitle: item.subtitle,
        provider: item.provider,
        localTrack: item.track,
      });
      if (out.length >= 7) break;
    }
    return out;
  }, [fields.title, recentSessions, suggestItems]);

  const showSuggestPopover =
    titleFocused && !detectedUrl && mergedSuggestions.length > 0;

  const chooseSuggestItem = (item: (typeof mergedSuggestions)[number]) => {
    setTitleFocused(false);
    setActiveIdx(-1);
    if (item.kind === 'local' && item.localTrack && onPlayLocalTrack) {
      onPlayLocalTrack(item.localTrack);
      return;
    }
    const next: ProSearchFields = {
      ...fields,
      title: item.text,
      artist:
        item.subtitle && !fields.artist.trim() ? item.subtitle : fields.artist,
    };
    onFieldsChange(next);
    onSubmit(next);
  };

  const toggleProvider = (pid: ProviderId) => {
    const exists = selection.providers.includes(pid);
    if (exists) {
      if (selection.providers.length <= 1) return;
      const nextList = selection.providers.filter((x) => x !== pid);
      onSelectionChange({
        mode: nextList.length > 1 ? 'multi' : 'single',
        providers: nextList,
      });
    } else {
      const nextList = [...selection.providers, pid];
      onSelectionChange({
        mode: nextList.length > 1 ? 'multi' : 'single',
        providers: nextList,
      });
    }
  };

  const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (showSuggestPopover) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((idx) =>
          idx < mergedSuggestions.length - 1 ? idx + 1 : 0,
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((idx) =>
          idx > 0 ? idx - 1 : mergedSuggestions.length - 1,
        );
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setTitleFocused(false);
        setActiveIdx(-1);
        return;
      }
    }
  };

  const renderSuggestPopover = () =>
    showSuggestPopover ? (
      <div className="absolute left-0 right-0 top-full mt-2 z-50 rounded-[22px] m3-popover overflow-hidden py-1.5 m3-hark-msg-enter">
        {mergedSuggestions.map((item, idx) => {
          const isHighlighted = idx === activeIdx;
          const pMeta = item.provider ? PROVIDER_UI_META[item.provider] : null;
          return (
            <button
              key={`${item.kind}_${item.provider ?? 'hist'}_${item.text}_${idx}`}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                chooseSuggestItem(item);
              }}
              onMouseEnter={() => setActiveIdx(idx)}
              className={`w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left text-[13.5px] cursor-pointer transition-colors ${
                isHighlighted
                  ? 'bg-[var(--accent)] text-[var(--foreground)]'
                  : 'text-[var(--foreground)]/90 hover:bg-[var(--accent)]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {item.kind === 'history' ? (
                  <Clock
                    size={12.5}
                    className="text-[var(--muted-foreground)] shrink-0"
                  />
                ) : item.kind === 'local' ? (
                  <HardDrive size={12.5} className="text-emerald-500 shrink-0" />
                ) : (
                  <Search
                    size={12.5}
                    className="text-[var(--muted-foreground)] shrink-0"
                  />
                )}
                <span className="truncate font-medium">{item.text}</span>
                {item.subtitle && (
                  <span className="text-[12px] text-[var(--muted-foreground)] truncate">
                    {item.subtitle}
                  </span>
                )}
              </div>
              {item.kind === 'local' ? (
                <span className="text-[10.5px] font-mono text-emerald-500 shrink-0">
                  {tr('本地播放')}
                </span>
              ) : pMeta ? (
                <span className="text-[10.5px] font-mono text-[var(--muted-foreground)] shrink-0">
                  {pMeta.short}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    ) : null;

  const renderSourcePopover = (alignClass = 'left-0 right-0') =>
    openPop === 'source' ? (
      <div
        className={`absolute ${alignClass} top-full mt-2 z-50 rounded-[24px] m3-popover p-3.5 space-y-3 m3-hark-msg-enter`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1">
            {SOURCE_PRESETS.map((preset) => {
              const built = buildSourcePreset(preset.id, providers);
              const active = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={!built}
                  onClick={() => built && onSelectionChange(built)}
                  className={`h-7 px-3 rounded-full text-[12px] cursor-pointer transition-colors disabled:opacity-35 m3-press ${
                    active
                      ? 'm3-hark-cta font-medium'
                      : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {tr(preset.label)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setOpenPop(null);
              onOpenSettings();
            }}
            title={tr('管理音源配置')}
            className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)] cursor-pointer transition-colors"
          >
            <Settings2 size={13} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {searchableProviders.map((p) => {
            const meta = PROVIDER_UI_META[p.manifest.id];
            const selected = selection.providers.includes(p.manifest.id);
            const ready = p.configured;
            return (
              <button
                key={p.manifest.id}
                type="button"
                disabled={!ready}
                onClick={() => ready && toggleProvider(p.manifest.id)}
                className={`h-9 px-3 rounded-[14px] text-[13px] flex items-center justify-between gap-2 cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
                  selected
                    ? 'bg-[var(--foreground)]/[0.10] text-[var(--foreground)] font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: selected
                        ? (meta?.color ?? '#888')
                        : 'currentColor',
                      opacity: selected ? 1 : 0.35,
                    }}
                  />
                  <span className="truncate">
                    {meta?.name ?? p.manifest.name}
                  </span>
                </span>
                {selected && <Check size={13} className="shrink-0 opacity-80" />}
              </button>
            );
          })}
        </div>
      </div>
    ) : null;

  const renderOrbPopovers = () => (
    <>
      {openPop === 'album' && (
        <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2.5 z-50 w-72 rounded-[22px] m3-popover p-3 space-y-2 m3-hark-msg-enter">
          <div className="flex items-center justify-between px-1 text-[12px] text-[var(--muted-foreground)]">
            <span>{tr('限定专辑名')}</span>
            {fields.album && (
              <button
                type="button"
                onClick={() => onFieldsChange({ ...fields, album: '' })}
                className="hover:text-[var(--foreground)] cursor-pointer"
              >
                {tr('清除')}
              </button>
            )}
          </div>
          <div className="h-10 px-3 rounded-[14px] bg-[var(--foreground)]/[0.06] flex items-center gap-2">
            <Disc3
              size={14}
              className="text-[var(--muted-foreground)] shrink-0"
            />
            <input
              type="text"
              autoFocus
              value={fields.album}
              onChange={(e) =>
                onFieldsChange({ ...fields, album: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setOpenPop(null);
                  if (canSubmit) onSubmit();
                }
              }}
              placeholder={tr('输入专辑名称...')}
              className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:outline-none"
            />
          </div>
        </div>
      )}

      {openPop === 'version' && (
        <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2.5 z-50 w-64 rounded-[22px] m3-popover p-2.5 m3-hark-msg-enter">
          <div className="px-2 pb-1.5 text-[11.5px] text-[var(--muted-foreground)]">
            {tr('版本筛选')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {VERSION_OPTIONS.map((v) => {
              const active = fields.version === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    onFieldsChange({ ...fields, version: v.id });
                    setOpenPop(null);
                  }}
                  className={`h-8 px-3 rounded-full text-[12.5px] cursor-pointer transition-colors m3-press ${
                    active
                      ? 'm3-hark-cta font-medium'
                      : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {tr(v.label)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {openPop === 'history' && (
        <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2.5 z-50 w-72 max-h-64 overflow-y-auto m3-no-scrollbar rounded-[22px] m3-popover p-2 space-y-0.5 m3-hark-msg-enter">
          <div className="px-2.5 py-1 text-[11.5px] text-[var(--muted-foreground)]">
            {tr('最近检索')}
          </div>
          {recentSearchChips.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-[12.5px] text-[var(--muted-foreground)]">
              {tr('暂无检索历史')}
            </div>
          ) : (
            recentSearchChips.map((chip) => (
              <div
                key={chip.id}
                className="group h-9 px-2.5 rounded-[13px] hover:bg-[var(--accent)] flex items-center justify-between gap-2 text-[13px] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpenPop(null);
                    const next: ProSearchFields = {
                      ...EMPTY_PRO_SEARCH_FIELDS,
                      title: chip.query,
                    };
                    onFieldsChange(next);
                    onSubmit(next);
                  }}
                  className="flex-1 min-w-0 text-left truncate text-[var(--foreground)]/90 hover:text-[var(--foreground)] cursor-pointer"
                >
                  {chip.query}
                </button>
                {onDeleteRecentSession && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteRecentSession(chip.id);
                    }}
                    className="opacity-0 group-hover:opacity-65 hover:!opacity-100 p-1 text-[var(--muted-foreground)] cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </>
  );

  // =========================================================================
  // MODE A: PURE HARK 3-ROW STACKED CAPSULES + FLOATING ORB ROW
  // =========================================================================
  if (mode === 'hero') {
    return (
      <form
        ref={rootRef}
        onSubmit={(e) => {
          e.preventDefault();
          if (
            showSuggestPopover &&
            activeIdx >= 0 &&
            mergedSuggestions[activeIdx]
          ) {
            chooseSuggestItem(mergedSuggestions[activeIdx]);
            return;
          }
          if (canSubmit) {
            setTitleFocused(false);
            setOpenPop(null);
            setActiveIdx(-1);
            onSubmit();
          }
        }}
        className="w-full space-y-3"
      >
        {/* Row 1: 歌名 (Full-width floating Hark capsule) */}
        <div className="relative">
          <div className="m3-hark-composer h-[52px] px-4.5 flex items-center gap-3">
            <Music2
              size={16}
              strokeWidth={1.85}
              className="text-[var(--muted-foreground)] shrink-0"
            />
            <input
              ref={titleInputRef}
              type="text"
              value={fields.title}
              onFocus={() => {
                setTitleFocused(true);
                setOpenPop(null);
              }}
              onChange={(e) => {
                onFieldsChange({ ...fields, title: e.target.value });
                if (!titleFocused) setTitleFocused(true);
              }}
              onKeyDown={handleTitleKeyDown}
              placeholder={tr('歌名')}
              className="flex-1 min-w-0 bg-transparent text-[15.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            {suggestLoading && titleFocused && !detectedUrl && (
              <Loader2
                size={14}
                className="animate-spin text-[var(--muted-foreground)] shrink-0"
              />
            )}
            {detectedUrl && (
              <span
                title={tr('已识别链接，回车直接解析')}
                className="inline-flex items-center gap-1 text-[12px] text-[var(--foreground)]/80 shrink-0"
              >
                <Link2 size={13} />
              </span>
            )}
            {fields.title && (
              <button
                type="button"
                onClick={() => {
                  onFieldsChange({ ...fields, title: '' });
                  titleInputRef?.current?.focus();
                }}
                className="p-1 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer shrink-0"
              >
                <X size={13.5} />
              </button>
            )}
          </div>
          {renderSuggestPopover()}
        </div>

        {/* Row 2: 歌手名 (Full-width floating Hark capsule) */}
        <div className="m3-hark-composer h-[52px] px-4.5 flex items-center gap-3">
          <User
            size={16}
            strokeWidth={1.85}
            className="text-[var(--muted-foreground)] shrink-0"
          />
          <input
            type="text"
            value={fields.artist}
            onFocus={() => setOpenPop(null)}
            onChange={(e) =>
              onFieldsChange({ ...fields, artist: e.target.value })
            }
            placeholder={tr('歌手')}
            className="flex-1 min-w-0 bg-transparent text-[15.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          {fields.artist && (
            <button
              type="button"
              onClick={() => onFieldsChange({ ...fields, artist: '' })}
              className="p-1 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer shrink-0"
            >
              <X size={13.5} />
            </button>
          )}
        </div>

        {/* Row 3: 歌曲来源 (Full-width floating Hark capsule selector) */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setTitleFocused(false);
              setOpenPop((v) => (v === 'source' ? null : 'source'));
            }}
            className="w-full m3-hark-composer h-[52px] px-4.5 flex items-center justify-between gap-3 text-left cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <Radio
                size={16}
                strokeWidth={1.85}
                className="text-[var(--muted-foreground)] shrink-0"
              />
              <span className="text-[15.5px] text-[var(--foreground)] truncate">
                {sourceSummaryLabel}
              </span>
            </span>

            <span className="flex items-center gap-2 shrink-0">
              <span className="flex items-center gap-1">
                {selection.providers.slice(0, 6).map((pid) => (
                  <span
                    key={pid}
                    className="w-2 h-2 rounded-full"
                    style={{
                      backgroundColor: PROVIDER_UI_META[pid]?.color ?? '#888',
                    }}
                  />
                ))}
              </span>
              <ChevronDown
                size={15}
                className={`text-[var(--muted-foreground)] transition-transform duration-150 ${
                  openPop === 'source' ? 'rotate-180' : ''
                }`}
              />
            </span>
          </button>
          {renderSourcePopover()}
        </div>

        {/* Bottom Row: Poised Floating Circular Orbs for Extra Components + Search CTA */}
        <div className="relative pt-3 flex items-center justify-center gap-3">
          {/* Orb 1: 专辑 */}
          <button
            type="button"
            onClick={() => setOpenPop((v) => (v === 'album' ? null : 'album'))}
            title={
              fields.album.trim() ? tr('专辑：{0}', fields.album.trim()) : tr('限定专辑')
            }
            className={`relative h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
              openPop === 'album' || fields.album.trim()
                ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                : 'm3-hark-orb-btn'
            }`}
          >
            <Disc3 size={16.5} strokeWidth={1.85} />
          </button>

          {/* Orb 2: 版本筛选 */}
          <button
            type="button"
            onClick={() =>
              setOpenPop((v) => (v === 'version' ? null : 'version'))
            }
            title={tr('版本：{0}', activeVersionLabel)}
            className={`relative h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
              openPop === 'version' || fields.version !== 'all'
                ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                : 'm3-hark-orb-btn'
            }`}
          >
            <SlidersHorizontal size={15.5} strokeWidth={1.85} />
          </button>

          {/* Orb 3: 跨源补全 */}
          <button
            type="button"
            onClick={() =>
              onEnrichModeChange(enrichMode === 'all' ? 'source-only' : 'all')
            }
            title={enrichMode === 'all' ? tr('跨源补全：已开启') : tr('跨源补全：已关闭')}
            className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
              enrichMode === 'all'
                ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                : 'm3-hark-orb-btn'
            }`}
          >
            <Sparkles size={15.5} strokeWidth={1.85} />
          </button>

          {/* Orb 4: 严格匹配 */}
          <button
            type="button"
            onClick={() =>
              onFieldsChange({ ...fields, strictMatch: !fields.strictMatch })
            }
            title={
              fields.strictMatch
                ? tr('严格匹配歌手/专辑：已开启')
                : tr('严格匹配歌手/专辑：已关闭')
            }
            className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
              fields.strictMatch
                ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                : 'm3-hark-orb-btn'
            }`}
          >
            <Crosshair size={15.5} strokeWidth={1.85} />
          </button>

          {/* Orb 5: 检索历史 */}
          <button
            type="button"
            onClick={() =>
              setOpenPop((v) => (v === 'history' ? null : 'history'))
            }
            title={tr('最近检索')}
            className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
              openPop === 'history'
                ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
                : 'm3-hark-orb-btn'
            }`}
          >
            <Clock size={15.5} strokeWidth={1.85} />
          </button>

          {/* Orb 6 (Optional): 重置 */}
          {hasAnyField && (
            <button
              type="button"
              onClick={() => {
                setOpenPop(null);
                onReset();
              }}
              title={tr('清空条件')}
              className="h-11 w-11 rounded-full m3-hark-orb-btn flex items-center justify-center cursor-pointer"
            >
              <RotateCcw size={15} strokeWidth={1.85} />
            </button>
          )}

          {/* Primary Search CTA Orb */}
          <button
            type="submit"
            disabled={!canSubmit || loading}
            title={detectedUrl ? tr('解析链接 (Enter)') : tr('开始搜歌 (Enter)')}
            className="h-11 w-11 rounded-full m3-hark-cta disabled:opacity-30 flex items-center justify-center cursor-pointer"
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <ArrowRight size={17} strokeWidth={2.1} />
            )}
          </button>

          {renderOrbPopovers()}
        </div>
      </form>
    );
  }

  // =========================================================================
  // MODE B: SLEEK TOP-DOCKED PILL + ORBS (Active Results View)
  // =========================================================================
  return (
    <form
      ref={rootRef}
      onSubmit={(e) => {
        e.preventDefault();
        if (
          showSuggestPopover &&
          activeIdx >= 0 &&
          mergedSuggestions[activeIdx]
        ) {
          chooseSuggestItem(mergedSuggestions[activeIdx]);
          return;
        }
        if (canSubmit) {
          setTitleFocused(false);
          setOpenPop(null);
          setActiveIdx(-1);
          onSubmit();
        }
      }}
      className="relative flex flex-wrap items-center justify-center gap-2"
    >
      {/* Unified 3-Segment Hark Frosted Search Capsule: 歌名 | 歌手 | 来源 */}
      <div className="@container relative flex-[1_1_25rem] min-w-0 m3-hark-composer h-11 px-3 flex items-center gap-2">
        {/* Segment 1: 歌名 */}
        <div className="flex-[1.35] min-w-0 flex items-center gap-2">
          <Music2
            size={14}
            className="text-[var(--muted-foreground)] shrink-0"
          />
          <input
            ref={titleInputRef}
            type="text"
            value={fields.title}
            onFocus={() => {
              setTitleFocused(true);
              setOpenPop(null);
            }}
            onChange={(e) => {
              onFieldsChange({ ...fields, title: e.target.value });
              if (!titleFocused) setTitleFocused(true);
            }}
            onKeyDown={handleTitleKeyDown}
            placeholder={tr('歌名')}
            className="flex-1 min-w-0 bg-transparent text-[14px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
        </div>

        <span className="h-4 w-px bg-[var(--border-strong)] shrink-0" />

        {/* Segment 2: 歌手 */}
        <div className="flex-1 min-w-0 flex items-center gap-2">
          <User size={14} className="text-[var(--muted-foreground)] shrink-0" />
          <input
            type="text"
            value={fields.artist}
            onFocus={() => setOpenPop(null)}
            onChange={(e) =>
              onFieldsChange({ ...fields, artist: e.target.value })
            }
            placeholder={tr('歌手')}
            className="flex-1 min-w-0 bg-transparent text-[14px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
        </div>

        <span className="h-4 w-px bg-[var(--border-strong)] shrink-0" />

        {/* Segment 3: 来源 */}
        <button
          type="button"
          onClick={() => {
            setTitleFocused(false);
            setOpenPop((v) => (v === 'source' ? null : 'source'));
          }}
          title={sourceSummaryLabel}
          className="inline-flex items-center gap-1.5 pl-1 pr-1.5 h-8 rounded-full hover:bg-[var(--accent)] text-[13px] text-[var(--foreground)]/85 shrink-0 cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-0.5">
            {selection.providers.slice(0, 3).map((pid) => (
              <span
                key={pid}
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: PROVIDER_UI_META[pid]?.color ?? '#888',
                }}
              />
            ))}
          </span>
          <span className="@max-[380px]:sr-only truncate max-w-[96px]">{sourceSummaryLabel}</span>
          <ChevronDown size={12} className="text-[var(--muted-foreground)]" />
        </button>

        {renderSuggestPopover()}
        {renderSourcePopover('right-0 w-72')}
      </div>

      {/* Compact Trailing Circular Orbs */}
      <div className="relative flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setOpenPop((v) => (v === 'album' ? null : 'album'))}
          title={fields.album.trim() ? tr('专辑：{0}', fields.album) : tr('限定专辑')}
          className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
            openPop === 'album' || fields.album.trim()
              ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
              : 'm3-hark-orb-btn'
          }`}
        >
          <Disc3 size={15.5} strokeWidth={1.85} />
        </button>

        <button
          type="button"
          onClick={() =>
            setOpenPop((v) => (v === 'version' ? null : 'version'))
          }
          title={tr('版本：{0}', activeVersionLabel)}
          className={`h-11 w-11 rounded-full flex items-center justify-center cursor-pointer ${
            openPop === 'version' || fields.version !== 'all'
              ? 'm3-hark-orb-btn m3-hark-orb-btn-active'
              : 'm3-hark-orb-btn'
          }`}
        >
          <SlidersHorizontal size={15} strokeWidth={1.85} />
        </button>

        <button
          type="submit"
          disabled={!canSubmit || loading}
          title={tr('检索')}
          className="h-11 w-11 rounded-full m3-hark-cta disabled:opacity-30 flex items-center justify-center cursor-pointer"
        >
          {loading ? (
            <Loader2 size={15.5} className="animate-spin" />
          ) : (
            <Search size={15.5} strokeWidth={2.1} />
          )}
        </button>

        {renderOrbPopovers()}
      </div>
    </form>
  );
}
