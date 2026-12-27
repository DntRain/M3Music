import type { CanonicalTrack, ProviderId, SourceVariant } from '@m3/shared';

export interface AudioSettings {
  autoFailover: boolean;
  crossfadeSec: number; // 0 = off, typical 1.5..6
  loudnessNormalize: boolean;
  mprisEnabled: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  autoFailover: true,
  crossfadeSec: 2.5,
  loudnessNormalize: true,
  mprisEnabled: true,
};

export const AUDIO_SETTINGS_STORAGE_KEY = 'm3-audio-settings-v1';

export function loadAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIO_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    const crossfadeSec =
      typeof parsed.crossfadeSec === 'number' &&
      Number.isFinite(parsed.crossfadeSec) &&
      parsed.crossfadeSec >= 0 &&
      parsed.crossfadeSec <= 10
        ? Math.round(parsed.crossfadeSec * 2) / 2
        : DEFAULT_AUDIO_SETTINGS.crossfadeSec;
    return {
      autoFailover:
        typeof parsed.autoFailover === 'boolean'
          ? parsed.autoFailover
          : DEFAULT_AUDIO_SETTINGS.autoFailover,
      crossfadeSec,
      loudnessNormalize:
        typeof parsed.loudnessNormalize === 'boolean'
          ? parsed.loudnessNormalize
          : DEFAULT_AUDIO_SETTINGS.loudnessNormalize,
      mprisEnabled:
        typeof parsed.mprisEnabled === 'boolean'
          ? parsed.mprisEnabled
          : DEFAULT_AUDIO_SETTINGS.mprisEnabled,
    };
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

export function saveAudioSettings(settings: AudioSettings): void {
  try {
    localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

const PLAYBACK_KIND_PRIORITY: Array<SourceVariant['playbackKind']> = [
  'local',
  'direct',
  'musickit',
  'youtube',
  'preview',
  'external',
];

export function variantAttemptKey(
  canonicalId: string,
  variant: Pick<SourceVariant, 'provider' | 'playbackKind' | 'providerTrackId'>,
): string {
  return `${canonicalId}::${variant.provider}::${variant.playbackKind}::${variant.providerTrackId}`;
}

export function isPlayableInApp(variant: SourceVariant): boolean {
  if (variant.playbackKind === 'local' || variant.playbackKind === 'direct') {
    return Boolean(variant.streamUrl);
  }
  if (variant.playbackKind === 'youtube') {
    return Boolean(variant.videoId);
  }
  if (variant.playbackKind === 'musickit') {
    return Boolean(variant.providerTrackId);
  }
  if (variant.playbackKind === 'preview') {
    return Boolean(variant.previewUrl);
  }
  return false;
}

export function isFullLengthKind(kind: SourceVariant['playbackKind']): boolean {
  return (
    kind === 'local' ||
    kind === 'direct' ||
    kind === 'musickit' ||
    kind === 'youtube'
  );
}

/**
 * Picks the next best playable SourceVariant for a track that has not yet been
 * attempted during the current playback session.
 *
 * When `preferFullLengthOnly` is true (e.g. upgrading away from a 30s VIP clip
 * or DRM preview), only full-length playable sources are considered.
 */
export function pickNextFallbackVariant(
  track: CanonicalTrack | null | undefined,
  triedKeys: ReadonlySet<string>,
  opts: {
    excludeProvider?: ProviderId;
    preferFullLengthOnly?: boolean;
  } = {},
): SourceVariant | undefined {
  if (!track || !Array.isArray(track.sources) || track.sources.length === 0) {
    return undefined;
  }

  const candidates: SourceVariant[] = [];
  for (const src of track.sources) {
    if (opts.excludeProvider && src.provider === opts.excludeProvider) {
      continue;
    }
    if (src.playbackKind === 'external') continue;
    if (opts.preferFullLengthOnly && !isFullLengthKind(src.playbackKind)) {
      continue;
    }
    if (isPlayableInApp(src)) {
      const key = variantAttemptKey(track.canonicalId, src);
      if (!triedKeys.has(key)) {
        candidates.push(src);
      }
    }
    // YouTube variants often carry both direct streamUrl and IFrame videoId
    if (src.provider === 'ytmusic') {
      if (src.playbackKind === 'youtube' && src.streamUrl) {
        const directAlt: SourceVariant = { ...src, playbackKind: 'direct' };
        if (!triedKeys.has(variantAttemptKey(track.canonicalId, directAlt))) {
          candidates.push(directAlt);
        }
      } else if (src.playbackKind === 'direct' && src.videoId) {
        const iframeAlt: SourceVariant = { ...src, playbackKind: 'youtube' };
        if (!triedKeys.has(variantAttemptKey(track.canonicalId, iframeAlt))) {
          candidates.push(iframeAlt);
        }
      }
    }
    // Apple Music variants with DRM failure can fall back to 30s preview if allowed
    if (
      !opts.preferFullLengthOnly &&
      src.playbackKind === 'musickit' &&
      src.previewUrl
    ) {
      const previewAlt: SourceVariant = { ...src, playbackKind: 'preview' };
      if (!triedKeys.has(variantAttemptKey(track.canonicalId, previewAlt))) {
        candidates.push(previewAlt);
      }
    }
  }

  if (candidates.length === 0) return undefined;

  candidates.sort((a, b) => {
    const rankA = PLAYBACK_KIND_PRIORITY.indexOf(a.playbackKind);
    const rankB = PLAYBACK_KIND_PRIORITY.indexOf(b.playbackKind);
    if (rankA !== rankB) return rankA - rankB;
    return (b.durationMs ?? 0) - (a.durationMs ?? 0);
  });

  return candidates[0];
}

/**
 * Detects whether a loaded audio stream is likely a truncated VIP trial clip
 * (e.g. ~30s QQ Music preview) when the canonical track metadata indicates a
 * full-length song (>= 65s).
 */
export function isLikelyVipPreviewClip(
  variant: SourceVariant | null | undefined,
  track: CanonicalTrack | null | undefined,
  loadedDurationSec: number,
): boolean {
  if (!variant || !track) return false;
  if (variant.playbackKind !== 'direct') return false;
  if (!Number.isFinite(loadedDurationSec) || loadedDurationSec <= 0) {
    return false;
  }
  const expectedDurMs = Math.max(
    track.durationMs ?? 0,
    ...track.sources.map((s) => s.durationMs ?? 0),
  );
  return loadedDurationSec <= 35 && expectedDurMs >= 65_000;
}

export function isSameOriginAudioUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (rawUrl.startsWith('/')) return true;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

export const PROVIDER_SHORT_NAME: Record<ProviderId, string> = {
  local: '本地音乐',
  subsonic: 'Subsonic',
  qqmusic: 'QQ Music',
  netease: '网易云音乐',
  bilibili: 'Bilibili',
  ytmusic: 'YouTube Music',
  apple: 'Apple Music',
  deezer: 'Deezer',
  spotify: 'Spotify',
  musicbrainz: 'MusicBrainz',
  lastfm: 'Last.fm',
  lrclib: 'LRCLIB',
};

// Keep the active track and its successors together as radio extends a long queue.
export function queueWindow<T>(tracks: T[], index: number) {
  const limit = 100;
  const start = Math.max(0, Math.min(index, tracks.length - limit));
  return { tracks: tracks.slice(start, start + limit), index: index - start, start };
}
