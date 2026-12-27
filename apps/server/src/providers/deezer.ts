import type {
  CanonicalTrack,
  SourceVariant,
  TrackCredit,
} from '@m3/shared';
import type {
  MusicProvider,
  ProviderMetadataResult,
  ProviderRadioFeedResult,
  ProviderRadioOptions,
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

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const limit = Math.min(Math.max(opts.limit, 1), 30);

    // 1) Style or Seed -> resolve matching Deezer artist -> native /artist/{id}/radio
    const query = opts.style?.trim()
      ? opts.style.trim()
      : opts.seedTrack
        ? `${opts.seedTrack.artists[0] ?? ''} ${opts.seedTrack.title}`.trim()
        : '';

    if (query) {
      try {
        const sr = await fetch(
          `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=10`,
          { signal: ctx.signal },
        );
        if (sr.ok) {
          const sJson = (await sr.json()) as {
            data?: Array<
              DeezerSearchTrack & { artist?: { id?: number; name?: string } }
            >;
          };
          const searchTracks = (sJson.data ?? []).filter((t) => t.id && t.title);
          const pick =
            searchTracks[
              Math.floor(Math.random() * Math.min(searchTracks.length, 4))
            ];
          const artistId = pick?.artist?.id;
          if (artistId) {
            const radioRes = await fetch(
              `https://api.deezer.com/artist/${artistId}/radio?limit=${Math.max(limit, 20)}`,
              { signal: ctx.signal },
            );
            if (radioRes.ok) {
              const rJson = (await radioRes.json()) as {
                data?: DeezerSearchTrack[];
              };
              const items = (rJson.data ?? [])
                .filter((t) => t.id && t.title)
                .map(mapDeezerTrack)
                .sort(() => Math.random() - 0.5);
              if (items.length > 0) {
                return {
                  items: items.slice(0, limit),
                  reason: opts.style ? `风格 · ${opts.style}` : '相似电台',
                };
              }
            }
          }
          if (searchTracks.length > 0) {
            return {
              items: searchTracks
                .map(mapDeezerTrack)
                .sort(() => Math.random() - 0.5)
                .slice(0, limit),
              reason: opts.style ? `风格 · ${opts.style}` : '相似发现',
            };
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    // 2) Native Deezer Public Radio stations (/radio/top -> /radio/{id}/tracks)
    const seq = opts.cursor?.startsWith('dz_radio:')
      ? Number(opts.cursor.split(':')[1] ?? 0)
      : 0;

    let stations = ctx.db.getCache<Array<{ id: number; title: string }>>(
      'deezer:radio_top_v1',
    );
    if (!stations) {
      try {
        const res = await fetch('https://api.deezer.com/radio/top?limit=25', {
          signal: ctx.signal,
        });
        if (res.ok) {
          const json = (await res.json()) as {
            data?: Array<{ id?: number; title?: string }>;
          };
          stations = (json.data ?? [])
            .filter((s): s is { id: number; title: string } =>
              Boolean(s.id && s.title),
            );
          if (stations.length > 0) {
            ctx.db.setCache('deezer:radio_top_v1', stations, 60 * 60 * 1000);
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    if (stations && stations.length > 0) {
      const station =
        (opts.channel
          ? stations.find((s) => String(s.id) === opts.channel)
          : undefined) ??
        stations[Math.floor(Math.random() * stations.length)]!;
      try {
        const tRes = await fetch(
          `https://api.deezer.com/radio/${station.id}/tracks?limit=${Math.max(limit, 25)}`,
          { signal: ctx.signal },
        );
        if (tRes.ok) {
          const tJson = (await tRes.json()) as { data?: DeezerSearchTrack[] };
          const items = (tJson.data ?? [])
            .filter((t) => t.id && t.title)
            .map(mapDeezerTrack)
            .sort(() => Math.random() - 0.5);
          if (items.length > 0) {
            return {
              items: items.slice(0, limit),
              nextCursor: `dz_radio:${seq + 1}`,
              reason: `Deezer · ${station.title}`,
            };
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    // 3) Fallback to global chart tracks shuffled
    const chartRes = await fetch(
      `https://api.deezer.com/chart/0/tracks?limit=${Math.max(limit, 30)}`,
      { signal: ctx.signal },
    );
    if (!chartRes.ok) return { items: [] };
    const chartJson = (await chartRes.json()) as { data?: DeezerSearchTrack[] };
    const items = (chartJson.data ?? [])
      .filter((t) => t.id && t.title)
      .map(mapDeezerTrack)
      .sort(() => Math.random() - 0.5);
    return {
      items: items.slice(0, limit),
      nextCursor: `dz_radio:${seq + 1}`,
      reason: 'Deezer 电台',
    };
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
