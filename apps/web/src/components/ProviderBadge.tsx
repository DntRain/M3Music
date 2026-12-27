import type { ProviderId, SourceVariant } from '@m3/shared';
import { PROVIDER_UI_META } from '../lib/api';
import { ProviderIcon } from './ProviderIcon';

export function ProviderBadge({
  provider,
  label,
  compact = false,
}: {
  provider: ProviderId;
  label?: string;
  compact?: boolean;
}) {
  const meta = PROVIDER_UI_META[provider] ?? {
    short: provider,
    name: provider,
    color: '#7c828f',
    bg: 'transparent',
  };

  // Icon-first badge: omit platform name text unless a custom non-platform label is explicitly passed
  const showCustomLabel =
    Boolean(label) && label !== meta.short && label !== meta.name;

  return (
    <span
      title={meta.name}
      aria-label={meta.name}
      className={`inline-flex items-center justify-center gap-1 rounded-full bg-[var(--accent)] text-[var(--muted-foreground)] font-mono leading-none shrink-0 ${
        showCustomLabel
          ? compact
            ? 'px-1.5 py-[3px] text-[10px]'
            : 'px-2 py-1 text-[11px]'
          : compact
            ? 'w-5 h-5'
            : 'w-6 h-6'
      }`}
    >
      <ProviderIcon provider={provider} size={compact ? 12 : 14} />
      {showCustomLabel && <span>{label}</span>}
    </span>
  );
}

export function ProviderDots({
  sources,
  max = 4,
}: {
  sources: SourceVariant[];
  max?: number;
}) {
  const seen = new Set<ProviderId>();
  const unique: ProviderId[] = [];
  for (const s of sources) {
    if (!seen.has(s.provider)) {
      seen.add(s.provider);
      unique.push(s.provider);
    }
  }
  const visible = unique.slice(0, max);
  const extra = unique.length - visible.length;

  return (
    <span className="inline-flex items-center gap-1 shrink-0">
      {visible.map((pid) => (
        <ProviderIcon key={pid} provider={pid} size={13} />
      ))}
      {extra > 0 && (
        <span className="text-[10px] font-mono text-[var(--muted-foreground)] leading-none pl-0.5">
          +{extra}
        </span>
      )}
    </span>
  );
}
