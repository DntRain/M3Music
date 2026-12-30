import type { ProviderId } from '@m3/shared';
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
