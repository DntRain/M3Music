import type { ProviderId } from '@m3/shared';
import { PROVIDER_UI_META } from '../lib/api';

export function ProviderIcon({
  provider,
  size = 14,
  colored = true,
  className = '',
  title,
}: {
  provider: ProviderId;
  size?: number;
  colored?: boolean;
  className?: string;
  title?: string;
}) {
  const meta = PROVIDER_UI_META[provider];
  const color = colored ? meta?.color ?? 'currentColor' : 'currentColor';
  const label = title ?? meta?.name ?? provider;

  return (
    <span
      title={label}
      aria-label={label}
      style={{ width: size, height: size, color }}
      className={`inline-flex items-center justify-center shrink-0 ${className}`}
    >
      {renderProviderSvg(provider, size)}
    </span>
  );
}

function renderProviderSvg(provider: ProviderId, size: number) {
  switch (provider) {
    case 'ytmusic':
      // YouTube Music circular play ring
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <circle
            cx="12"
            cy="12"
            r="6.2"
            stroke="#ffffff"
            strokeWidth="1.35"
            opacity="0.92"
          />
          <polygon points="10.2,8.8 16,12 10.2,15.2" fill="#ffffff" />
        </svg>
      );

    case 'qqmusic':
      // QQ Music iconic tilted eighth-note silhouette
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.16" />
          <path
            d="M14.8 5.2v9.15a3.15 3.15 0 1 1-1.85-2.86V7.5l5.15-1.35v2.35l-3.3.85z"
            fill="currentColor"
          />
        </svg>
      );

    case 'netease':
      // NetEase Cloud Music iconic swirl-clef badge
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path
            d="M14.3 6.2c-.9.3-1.4 1.1-1.3 2.1l.4 4.1a2.1 2.1 0 1 1-1.6-1.8c-.4-1.2-1.8-1.9-3.1-1.3-1.7.7-2.4 2.8-1.6 4.7.8 2 3.2 3.1 5.5 2.4 2.4-.7 3.8-3 3.4-5.4-.3-1.9-1.7-3.3-3.5-3.6l.2-1.4c.1-.7.7-1.1 1.4-1l1.2.2"
            stroke="#ffffff"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'bilibili':
      // Bilibili iconic TV with tilted antennas & eyes
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M7.5 4.2 10 6.8M16.5 4.2 14 6.8"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect
            x="3.2"
            y="6.8"
            width="17.6"
            height="12.6"
            rx="3.4"
            stroke="currentColor"
            strokeWidth="1.9"
          />
          <path
            d="M8.5 11.4v2.6M15.5 11.4v2.6"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'apple':
      // Apple Music beamed notes inside rounded badge
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="currentColor" />
          <path
            d="M15.8 6.8 9.8 8.3v7.1a1.75 1.75 0 1 1-1.2-1.66V7.5c0-.4.27-.75.66-.85l6.6-1.62c.53-.13 1.04.27 1.04.82v7.6a1.75 1.75 0 1 1-1.1-1.63V6.8z"
            fill="#ffffff"
          />
        </svg>
      );

    case 'deezer':
      // Deezer iconic equalizer bars
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <rect x="3" y="13.5" width="3.2" height="6.5" rx="1.4" fill="currentColor" opacity="0.65" />
          <rect x="7.8" y="9.5" width="3.2" height="10.5" rx="1.4" fill="currentColor" opacity="0.82" />
          <rect x="12.6" y="5" width="3.2" height="15" rx="1.4" fill="currentColor" />
          <rect x="17.4" y="10.5" width="3.2" height="9.5" rx="1.4" fill="currentColor" opacity="0.78" />
        </svg>
      );

    case 'spotify':
      // Spotify circular three-arc sound wave
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path
            d="M7.2 9.7c3.3-1 7-.7 9.8.9M8 12.7c2.7-.8 5.7-.5 8 .8M8.8 15.5c2.1-.6 4.4-.4 6.2.6"
            stroke="#ffffff"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'local':
      // Local disk / folder audio icon
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <rect
            x="3.5"
            y="4.5"
            width="17"
            height="15"
            rx="3.2"
            stroke="currentColor"
            strokeWidth="1.9"
          />
          <circle cx="12" cy="12" r="3.4" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="12" cy="12" r="1.1" fill="currentColor" />
        </svg>
      );

    case 'subsonic':
      // Subsonic / Navidrome self-hosted wave server
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M7.5 13.5c1.2-3 3.2-4.5 4.5-4.5s3.3 1.5 4.5 4.5M9.5 15.5c.8-1.6 1.7-2.4 2.5-2.4s1.7.8 2.5 2.4"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'lrclib':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M4.5 7h15M4.5 12h11M4.5 17h13"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'musicbrainz':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <polygon
            points="12,3 19.5,7.5 19.5,16.5 12,21 4.5,16.5 4.5,7.5"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" />
        </svg>
      );

    case 'lastfm':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M4 12h3l2.2-5 3.6 10 2.4-5H20"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}
