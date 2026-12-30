import { tr, useLanguage } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Lock, Search, Settings2 } from 'lucide-react';
import type {
  AiChatActionDirective,
  CanonicalTrack,
  ProviderId,
  ProviderPublicState,
} from '@m3/shared';
import { PROVIDER_UI_META } from '../lib/api';
import { ProviderIcon } from './ProviderIcon';

export interface SourceSelection {
  mode: 'single' | 'multi';
  providers: ProviderId[];
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tracks?: CanonicalTrack[];
  action?: AiChatActionDirective;
  followUps?: string[];
  skillsUsed?: string[];
  savedPlaylistName?: string;
  actionNote?: string;
  timestamp: number;
}

export interface SearchSession {
  id: string;
  kind?: 'search' | 'chat';
  query: string;
  selection: SourceSelection;
  enrichMode: 'all' | 'source-only';
  chatMessages?: ChatMessageRecord[];
  timestamp: number;
}

export type SourcePresetId = 'all' | 'cn' | 'global' | 'local';

export const SOURCE_PRESETS: Array<{ id: SourcePresetId; label: string }> = [
  { id: 'all', label: '全源' },
  { id: 'cn', label: '国内' },
  { id: 'global', label: '海外' },
  { id: 'local', label: '本地' },
];

export function buildSourcePreset(
  preset: SourcePresetId,
  providers: ProviderPublicState[],
): SourceSelection | null {
  const ready = providers.filter(
    (p) =>
      p.manifest.capabilities.includes('search') && p.enabled && p.configured,
  );
  const matched =
    preset === 'all'
      ? ready
      : ready.filter((p) => p.manifest.category === preset);
  if (matched.length === 0) return null;
  const ids = matched.map((p) => p.manifest.id);
  return {
    mode: ids.length === 1 ? 'single' : 'multi',
    providers: ids,
  };
}

export function detectActivePreset(
  selection: SourceSelection,
  providers: ProviderPublicState[],
): SourcePresetId | null {
  const currentKey = [...new Set(selection.providers)].sort().join(',');
  for (const preset of SOURCE_PRESETS) {
    const built = buildSourcePreset(preset.id, providers);
    if (!built) continue;
    const presetKey = [...new Set(built.providers)].sort().join(',');
    if (currentKey === presetKey) return preset.id;
  }
  return null;
}

const RAIL_CATEGORIES: Array<{
  id: 'all' | 'cn' | 'global' | 'local';
  short: string;
  title: string;
}> = [
  { id: 'all', short: 'All', title: '全部' },
  { id: 'cn', short: 'CN', title: '国内' },
  { id: 'global', short: 'GL', title: '海外' },
  { id: 'local', short: 'LO', title: '本地' },
];

export function describeSourceSelection(
  selection: SourceSelection,
  providers: ProviderPublicState[],
): { label: string; dotColor: string } {
  if (selection.mode === 'single' || selection.providers.length === 1) {
    const id = selection.providers[0] ?? 'ytmusic';
    const meta = PROVIDER_UI_META[id];
    const match = providers.find((p) => p.manifest.id === id);
    return {
      label: meta?.name ?? match?.manifest.name ?? id,
      dotColor: meta?.color ?? '#a3a3a3',
    };
  }
  return {
    label: tr('{0} 源', selection.providers.length),
    dotColor: 'var(--primary)',
  };
}

export function SourceModelPicker({
  selection,
  onChange,
  providers,
  onOpenSettings,
  placement = 'bottom',
}: {
  selection: SourceSelection;
  onChange: (next: SourceSelection) => void;
  providers: ProviderPublicState[];
  onOpenSettings: () => void;
  placement?: 'top' | 'bottom';
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<'all' | 'cn' | 'global' | 'local'>(
    'all',
  );
  const [filter, setFilter] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);

  const searchableProviders = useMemo(
    () =>
      providers.filter((p) => p.manifest.capabilities.includes('search')),
    [providers],
  );

  useEffect(() => {
    if (!open) return;
    setFilter('');
    setTimeout(() => filterInputRef.current?.focus(), 20);

    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const language = useLanguage();
  const filteredList = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return searchableProviders.filter((p) => {
      if (category !== 'all' && p.manifest.category !== category) return false;
      if (!q) return true;
      return (
        tr(p.manifest.name).toLowerCase().includes(q) ||
        p.manifest.shortName.toLowerCase().includes(q) ||
        p.manifest.id.toLowerCase().includes(q)
      );
    });
  }, [searchableProviders, category, filter, language]);

  const activeSummary = describeSourceSelection(selection, providers);

  const handleSelectProvider = (p: ProviderPublicState) => {
    if (!p.configured || !p.enabled) {
      setOpen(false);
      onOpenSettings();
      return;
    }

    const id = p.manifest.id;
    if (selection.mode === 'single') {
      onChange({ mode: 'single', providers: [id] });
      setOpen(false);
      return;
    }

    const exists = selection.providers.includes(id);
    if (exists) {
      if (selection.providers.length <= 1) return;
      onChange({
        mode: 'multi',
        providers: selection.providers.filter((x) => x !== id),
      });
    } else {
      onChange({
        mode: 'multi',
        providers: [...selection.providers, id],
      });
    }
  };

  const switchMode = (nextMode: 'single' | 'multi') => {
    if (nextMode === selection.mode) return;
    if (nextMode === 'single') {
      onChange({
        mode: 'single',
        providers: [selection.providers[0] ?? 'ytmusic'],
      });
    } else {
      const readyDefaults = searchableProviders
        .filter((p) => p.enabled && p.configured)
        .map((p) => p.manifest.id);
      const initial =
        selection.providers.length > 0
          ? selection.providers
          : readyDefaults.slice(0, 4);
      onChange({ mode: 'multi', providers: initial });
    }
  };

  const activePreset = useMemo(
    () => detectActivePreset(selection, providers),
    [selection, providers],
  );

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-popup-open={open ? 'true' : undefined}
        className="h-7.5 px-2.5 rounded-full m3-hark-action-btn data-[popup-open=true]:bg-[var(--card)] flex items-center gap-1.5 text-xs text-[var(--foreground)] cursor-pointer"
        title={tr('音源: {0}', activeSummary.label)}
      >
        {selection.mode === 'single' || selection.providers.length <= 1 ? (
          <ProviderIcon
            provider={selection.providers[0] ?? 'ytmusic'}
            size={14}
          />
        ) : (
          <span className="inline-flex items-center gap-1">
            {selection.providers.slice(0, 4).map((pid) => (
              <ProviderIcon key={pid} provider={pid} size={13} />
            ))}
            {selection.providers.length > 4 && (
              <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                +{selection.providers.length - 4}
              </span>
            )}
          </span>
        )}
        <ChevronDown size={12} className="text-[var(--muted-foreground)]" />
      </button>

      {open && (
        <div
          className={`absolute left-0 z-50 w-[316px] rounded-[22px] m3-popover overflow-hidden flex flex-col ${
            placement === 'top' ? 'bottom-10' : 'top-10'
          }`}
        >
          {/* Quick Multi-Source Presets */}
          <div className="px-2 py-1.5 border-b border-[var(--border)] bg-[var(--muted)]/60 flex items-center gap-1">
            {SOURCE_PRESETS.map((preset) => {
              const built = buildSourcePreset(preset.id, providers);
              const isActive = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={!built}
                  onClick={() => {
                    if (!built) return;
                    onChange(built);
                    setOpen(false);
                  }}
                  className={`flex-1 h-6 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-default ${
                    isActive
                      ? 'bg-[var(--card)] text-[var(--foreground)] shadow-2xs ring-1 ring-[var(--border-strong)]'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                  }`}
                >
                  {tr(preset.label)}
                </button>
              );
            })}
          </div>

          <div className="flex h-[244px] min-h-0">
            {/* Left Category Rail */}
            <div className="w-10 shrink-0 bg-[var(--muted)] border-r border-[var(--border)] py-1.5 flex flex-col items-center gap-1">
              {RAIL_CATEGORIES.map((cat) => {
                const active = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    title={tr(cat.title)}
                    className={`relative w-7 h-7 rounded-md flex items-center justify-center font-mono text-[10px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--foreground)]'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--accent)]'
                    }`}
                  >
                    {active && (
                      <span className="absolute -left-1.5 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[var(--primary)]" />
                    )}
                    {cat.short}
                  </button>
                );
              })}
            </div>

            {/* Right List */}
            <div className="flex-1 flex flex-col min-w-0">
              <div className="h-8 px-2 border-b border-[var(--border)] flex items-center gap-1">
                <div className="relative flex-1 min-w-0">
                  <Search
                    size={11}
                    className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
                  />
                  <input
                    ref={filterInputRef}
                    type="text"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={tr('筛选...')}
                    className="w-full h-6 pl-5 pr-1.5 rounded bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                  />
                </div>

                <div className="flex items-center rounded-md border border-[var(--border)] bg-[var(--background)] p-0.5 text-[10px] shrink-0">
                  <button
                    type="button"
                    onClick={() => switchMode('single')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      selection.mode === 'single'
                        ? 'bg-[var(--accent)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)]'
                    }`}
                  >
                    {tr('单')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('multi')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      selection.mode === 'multi'
                        ? 'bg-[var(--accent)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)]'
                    }`}
                  >
                    {tr('多')}
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
                {filteredList.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                    {tr('无结果')}
                  </div>
                ) : (
                  filteredList.map((p) => {
                    const id = p.manifest.id;
                    const meta = PROVIDER_UI_META[id];
                    const selected = selection.providers.includes(id);
                    const ready = p.enabled && p.configured;

                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleSelectProvider(p)}
                        className={`w-full h-8 px-2 rounded-md flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent)] text-[var(--foreground)]'
                            : 'hover:bg-[var(--accent)] text-[var(--foreground)]'
                        } ${!ready ? 'opacity-50' : ''}`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <ProviderIcon
                            provider={id}
                            size={14}
                            colored={ready}
                          />
                          <span className="text-xs truncate">
                            {tr(p.manifest.name)}
                          </span>
                        </span>

                        {selected && ready ? (
                          <Check
                            size={12}
                            className="text-[var(--foreground)] shrink-0"
                          />
                        ) : !ready ? (
                          <Lock
                            size={11}
                            className="text-[var(--muted-foreground)] shrink-0"
                          />
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="px-2.5 py-1.5 border-t border-[var(--border)] bg-[var(--muted)] flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1 cursor-pointer"
            >
              <Settings2 size={11} />
              <span>{tr('设置...')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
