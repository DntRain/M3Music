import { useEffect, useId, useRef, useState, type ComponentProps } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import type { CanonicalTrack, ProviderId, SourceVariant } from '@m3/shared';
import { PROVIDER_UI_META, formatDuration, playbackBadgeLabel } from '../lib/api';
import { tr } from '../lib/i18n';
import { ProviderIcon } from './ProviderIcon';

interface TrackDetailsProps {
  track: CanonicalTrack;
  variant?: SourceVariant;
  preferredProvider?: ProviderId;
  metaLabel?: string;
  metaText?: string;
}

function TrackDetails({
  track,
  variant,
  preferredProvider,
  metaLabel,
  metaText,
}: TrackDetailsProps) {
  const sources = variant ? [variant] : track.sources;
  const provider = preferredProvider ?? track.primarySource;
  const primary = sources.find((s) => s.provider === provider) ?? sources[0];
  const fields = [
    [tr('所属专辑'), variant?.album ?? track.album ?? primary?.album],
    [metaLabel, metaText],
    [tr('发行'), primary?.releaseDate],
    [tr('风格'), primary?.genres?.join(' / ')],
    ['ISRC', variant?.isrc ?? track.isrc ?? primary?.isrc],
  ];

  return (
    <dl className="grid grid-cols-2 @min-[540px]:grid-cols-3 @min-[820px]:grid-cols-4 gap-x-5 gap-y-3 px-2 pt-1 pb-4 text-xs wrap-anywhere select-text">
      {fields.map(([label, value]) => label && value ? (
        <div key={label}>
          <dt className="text-[11px] opacity-60">{label}</dt>
          <dd className="mt-0.5">{value}</dd>
        </div>
      ) : null)}
      {sources.length > 0 && (
        <div className="col-span-full">
          <dt className="text-[11px] opacity-60">{tr('音源')}</dt>
          <dd className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
            {sources.map((source) => (
              <span
                key={`${source.provider}_${source.providerTrackId}`}
                className="inline-flex items-center gap-1.5"
              >
                <ProviderIcon provider={source.provider} size={14} />
                {PROVIDER_UI_META[source.provider]?.name ?? source.provider}
                <span className="opacity-60">{playbackBadgeLabel(source)}</span>
                {source.externalUrl && (
                  <a
                    href={source.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    title={tr('外部打开')}
                    className="opacity-60 hover:opacity-100"
                  >
                    <ExternalLink size={12} />
                  </a>
                )}
              </span>
            ))}
          </dd>
        </div>
      )}
    </dl>
  );
}

export function ExpandableTrackRow({
  track,
  variant,
  preferredProvider,
  metaLabel,
  metaText,
  children,
  ...rowProps
}: TrackDetailsProps & ComponentProps<'div'>) {
  const [expanded, setExpanded] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const detailsId = useId();
  const duration = variant?.durationMs ?? track.durationMs ??
    track.sources.find((source) => source.provider === (preferredProvider ?? track.primarySource))?.durationMs;
  const label = expanded ? tr('收起详情') : tr('展开详情');

  useEffect(() => {
    if (expanded) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  return (
    <div ref={rowRef} className="@container min-w-0">
      <div {...rowProps} data-expanded={expanded}>
        {children}
        <span className="shrink-0 text-right font-mono text-[11.5px] tabular-nums opacity-60">
          {formatDuration(duration)}
        </span>
        <button
          type="button"
          title={label}
          aria-label={`${label} · ${variant?.title ?? track.title}`}
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((open) => !open);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
          }}
          className="size-8 shrink-0 grid place-items-center rounded-full opacity-60 hover:opacity-100 aria-expanded:opacity-100 hover:bg-current/10 cursor-pointer"
        >
          <ChevronDown
            size={16}
            className={`motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
      </div>
      <div id={detailsId} hidden={!expanded}>
        {expanded && (
          <TrackDetails
            track={track}
            variant={variant}
            preferredProvider={preferredProvider}
            metaLabel={metaLabel}
            metaText={metaText}
          />
        )}
      </div>
    </div>
  );
}
