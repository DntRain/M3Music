import type {
  CanonicalTrack,
  SourceVariant,
  TrackCredit,
} from '@m3/shared';
import type {
  MusicProvider,
  ProviderMetadataResult,
  ProviderRecommendationShelf,
  ProviderRuntimeContext,
  ProviderSearchOptions,
  ProviderSearchPageResult,
} from './base.js';

function mapDeezerTrack(t: DeezerSearchTrack): SourceVariant {
  return {
    provider: 'deezer',
    providerTrackId: String(t.id),
    title: t.title!,
    artists: t.artist?.name ? [t.artist.name] : ['Deezer'],
    album: t.album?.title || undefined,
    coverUrl: t.album?.cover_big || t.album?.cover_medium || undefined,
    durationMs:
      typeof t.duration === 'number' && t.duration > 0
        ? t.duration * 1000
        : undefined,
    playbackKind: t.preview ? 'preview' : 'external',
    previewUrl: t.preview || undefined,
    externalUrl: t.link || `https://www.deezer.com/track/${t.id}`,
    qualityLabel: t.preview ? '30s MP3 试听' : 'Deezer 目录',
    explicit: Boolean(t.explicit_lyrics),
  };
}

interface DeezerSearchTrack {
  id?: number;
  title?: string;
  duration?: number;
  preview?: string;
  link?: string;
  explicit_lyrics?: boolean;
  artist?: { name?: string };
  album?: { title?: string; cover_big?: string; cover_medium?: string };
}

interface DeezerTrackDetail {
  id?: number;
  isrc?: string;
  bpm?: number;
  gain?: number;
  release_date?: string;
  explicit_lyrics?: boolean;
  contributors?: Array<{ name?: string; role?: string }>;
}

export const deezerProvider: MusicProvider = {
  manifest: {
    id: 'deezer',
    name: 'Deezer',
    shortName: 'DZ',
    category: 'global',
    capabilities: ['search', 'stream', 'metadata'],
    requiresConfig: false,
    defaultEnabled: true,
    accentColor: '#a855f7',
    description:
      '提供全球曲库搜索、30 秒 MP3 试听流，以及 ISRC、BPM、ReplayGain 响度与发行日期等音频元数据。',
    configSchema: [],
  },

  isConfigured() {
    return true;
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const page = Math.max(1, opts?.page ?? 1);
    const index = (page - 1) * limit;
    const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}&index=${index}`;
    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) {
      throw new Error(`Deezer search HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      data?: DeezerSearchTrack[];
      next?: string;
    };
    const items = (json.data ?? [])
      .filter((t) => t.id && t.title)
      .map(mapDeezerTrack);

    return {
      items,
      hasMore: Boolean(json.next),
    };
  },

  async getRecommendations(
    ctx: ProviderRuntimeContext,
    limit = 20,
  ): Promise<ProviderRecommendationShelf[]> {
    const res = await fetch(
      `https://api.deezer.com/chart/0/tracks?limit=${limit}`,
      { signal: ctx.signal },
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: DeezerSearchTrack[] };
    const items = (json.data ?? [])
      .filter((t) => t.id && t.title)
      .slice(0, limit)
      .map(mapDeezerTrack);

    return items.length > 0
      ? [{ id: 'deezer_chart', title: 'Deezer 全球榜', items }]
      : [];
  },

  async getMetadata(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<ProviderMetadataResult | null> {
    const id = variant?.providerTrackId;
    if (!id) return null;

    const cacheKey = `deezer:track:${id}`;
    let detail = ctx.db.getCache<DeezerTrackDetail>(cacheKey);
    if (!detail) {
      const res = await fetch(`https://api.deezer.com/track/${id}`, {
        signal: ctx.signal,
      });
      if (!res.ok) return null;
      detail = (await res.json()) as DeezerTrackDetail;
      ctx.db.setCache(cacheKey, detail, 12 * 60 * 60 * 1000);
    }

    const credits: TrackCredit[] = (detail.contributors ?? [])
      .filter((c) => c.name)
      .map((c) => ({
        role: c.role || 'Contributor',
        name: c.name!,
        provider: 'deezer',
      }));

    return {
      isrc: detail.isrc || undefined,
      bpm: typeof detail.bpm === 'number' && detail.bpm > 0 ? detail.bpm : undefined,
      replayGainDb:
        typeof detail.gain === 'number' ? detail.gain : undefined,
      releaseDate: detail.release_date || undefined,
      explicit: detail.explicit_lyrics,
      credits: credits.length > 0 ? credits : undefined,
    };
  },

  async healthCheck(ctx) {
    const res = await fetch('https://api.deezer.com/search?q=queen&limit=1', {
      signal: ctx.signal,
    });
    return {
      ok: res.ok,
      message: res.ok ? 'Deezer API 正常' : `HTTP ${res.status}`,
    };
  },
};
