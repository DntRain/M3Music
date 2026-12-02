import type { ProviderId, SourceVariant } from '@m3/shared';
import { PROVIDER_UI_META } from '../lib/api';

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

  return (
    <span
      title={meta.name}
      className={`inline-flex items-center gap-1.5 rounded bg-[var(--accent)] text-[var(--muted-foreground)] font-mono leading-none ${
        compact ? 'px-1.5 py-[3px] text-[10px]' : 'px-2 py-1 text-[11px]'
      }`}
    >
      <span
        className="w-[5px] h-[5px] rounded-full shrink-0"
        style={{ backgroundColor: meta.color }}
      />
      <span>{label ?? meta.short}</span>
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
      {visible.map((pid) => {
        const meta = PROVIDER_UI_META[pid];
        return (
          <span
            key={pid}
            title={meta?.name ?? pid}
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: meta?.color ?? '#7c828f' }}
          />
        );
      })}
      {extra > 0 && (
        <span className="text-[10px] font-mono text-[var(--muted-foreground)] leading-none pl-0.5">
          +{extra}
        </span>
      )}
    </span>
  );
}
