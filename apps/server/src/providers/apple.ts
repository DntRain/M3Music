import {
  decodeHtmlEntities,
  stripHtmlTags,
  type CanonicalTrack,
  type CloudPlaylistSummary,
  type LyricBundle,
  type LyricLine,
  type SourceVariant,
} from '@m3/shared';
import type {
  MusicProvider,
  ProviderCloudPlaylistTracksResult,
  ProviderMetadataResult,
  ProviderRadioFeedResult,
  ProviderRadioOptions,
  ProviderRecommendationShelf,
  ProviderRuntimeContext,
  ProviderSearchOptions,
  ProviderSearchPageResult,
} from './base.js';

interface AppleAmpSongItem {
  id?: string;
  attributes?: {
    name?: string;
    artistName?: string;
    albumName?: string;
    durationInMillis?: number;
    isrc?: string;
    releaseDate?: string;
    genreNames?: string[];
    contentRating?: string;
    url?: string;
    artwork?: { url?: string };
    previews?: Array<{ url?: string }>;
    playParams?: { id?: string; catalogId?: string };
  };
}

function resolveAppleAmpStorefront(config: Record<string, unknown>): string {
  const { storefront } = getAppleCredentials(config);
  const rawSf =
    (storefront && storefront !== 'auto' ? storefront : undefined) ||
    (typeof config.accountDetail === 'string' && config.accountDetail.length === 2
      ? config.accountDetail
      : 'us');
  return rawSf.toLowerCase();
}

function buildAppleAmpHeaders(
  developerToken: string,
  mediaUserToken?: string,
): Record<string, string> {
  return {
    Authorization: `Bearer ${developerToken}`,
    Origin: 'https://music.apple.com',
    Referer: 'https://music.apple.com/',
    ...(mediaUserToken ? { 'Media-User-Token': mediaUserToken } : {}),
  };
}

function mapAppleAmpSongToVariant(
  song: AppleAmpSongItem,
  sf: string,
  loggedIn: boolean,
): SourceVariant | null {
  const attr = song.attributes;
  const trackId = (attr?.playParams?.catalogId || song.id || '').trim();
  const title = attr?.name?.trim();
  if (!trackId || !title) return null;

  const cover = attr?.artwork?.url
    ? attr.artwork.url.replace('{w}x{h}', '600x600')
    : undefined;
  const previewUrl = attr?.previews?.[0]?.url || undefined;
  const artists = attr?.artistName
    ? attr.artistName
        .split(/[,&]/)
        .map((a) => a.trim())
        .filter(Boolean)
    : ['Apple Music'];

  return {
    provider: 'apple',
    providerTrackId: trackId,
    title,
    artists: artists.length > 0 ? artists : ['Apple Music'],
    album: attr?.albumName || undefined,
    coverUrl: cover,
    durationMs: attr?.durationInMillis || undefined,
    playbackKind: loggedIn ? 'musickit' : previewUrl ? 'preview' : 'external',
    previewUrl,
    externalUrl: attr?.url || undefined,
    qualityLabel: loggedIn
      ? 'Apple Music'
      : previewUrl
        ? '30s AAC 试听'
        : 'Apple Music 直达',
    isrc: attr?.isrc || undefined,
    releaseDate: attr?.releaseDate?.slice(0, 10) || undefined,
    genres: attr?.genreNames?.filter(Boolean),
    explicit: attr?.contentRating === 'explicit',
    extra: { storefront: sf },
  };
}

interface ITunesSong {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
  trackViewUrl?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackExplicitness?: string;
  trackNumber?: number;
  discNumber?: number;
}

export function getAppleCredentials(config: Record<string, unknown>): {
  mediaUserToken: string;
  developerToken: string;
  storefront: string;
} {
  const mediaUserToken =
    typeof config.mediaUserToken === 'string'
      ? config.mediaUserToken.trim()
      : '';
  const developerToken =
    typeof config.developerToken === 'string'
      ? config.developerToken.trim()
      : '';
  const storefront =
    typeof config.storefront === 'string' ? config.storefront.trim() : 'auto';
  return { mediaUserToken, developerToken, storefront };
}

export function hasAppleAuth(config: Record<string, unknown>): boolean {
  const { mediaUserToken, developerToken } = getAppleCredentials(config);
  return Boolean(mediaUserToken && developerToken);
}

export function parseAppleTtmlTimeMs(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d+(?:\.\d+)?s$/i.test(trimmed)) {
    const sec = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(sec) ? Math.round(sec * 1000) : undefined;
  }

  const colonParts = trimmed.split(':');
  if (colonParts.length === 3) {
    const h = Number.parseInt(colonParts[0], 10);
    const m = Number.parseInt(colonParts[1], 10);
    const s = Number.parseFloat(colonParts[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      return Math.round((h * 3600 + m * 60 + s) * 1000);
    }
    return undefined;
  }

  if (colonParts.length === 2) {
    const m = Number.parseInt(colonParts[0], 10);
    const s = Number.parseFloat(colonParts[1]);
    if (Number.isFinite(m) && Number.isFinite(s)) {
      return Math.round((m * 60 + s) * 1000);
    }
    return undefined;
  }

  const sec = Number.parseFloat(trimmed);
  return Number.isFinite(sec) ? Math.round(sec * 1000) : undefined;
}

export function parseAppleTtmlLyrics(ttml: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let match: RegExpExecArray | null;

  while ((match = pRegex.exec(ttml)) !== null) {
    const attrs = match[1] ?? '';
    let inner = match[2] ?? '';

    const beginMatch = attrs.match(/\bbegin="([^"]+)"/i);
    const timeMs = beginMatch
      ? parseAppleTtmlTimeMs(beginMatch[1])
      : undefined;

    let translation: string | undefined;
    const transRegex =
      /<span\b[^>]*ttm:role="x-translation"[^>]*>([\s\S]*?)<\/span>/gi;
    const transParts: string[] = [];
    inner = inner.replace(transRegex, (_full, body: string) => {
      const cleaned = decodeHtmlEntities(stripHtmlTags(body))
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned) transParts.push(cleaned);
      return '';
    });
    if (transParts.length > 0) {
      translation = transParts.join(' ');
    }

    const text = decodeHtmlEntities(stripHtmlTags(inner))
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;

    lines.push({
      ...(timeMs !== undefined ? { timeMs } : {}),
      text,
      ...(translation ? { translation } : {}),
    });
  }

  lines.sort((a, b) => (a.timeMs ?? 0) - (b.timeMs ?? 0));
  return lines;
}

function resolveStorefront(query: string, configured?: unknown): string {
  const sf = typeof configured === 'string' ? configured.trim() : 'auto';
  if (sf && sf !== 'auto') return sf;
  return /[\u4e00-\u9fff\u3040-\u30ff]/.test(query) ? 'TW' : 'US';
}

export const appleMusicProvider: MusicProvider = {
  manifest: {
    id: 'apple',
    name: 'Apple Music',
    shortName: 'AM',
    category: 'global',
    capabilities: ['search', 'stream', 'lyrics', 'metadata'],
    requiresConfig: false,
    supportsLogin: true,
    defaultEnabled: true,
    accentColor: '#f43f5e',
    description:
      'Apple Music 目录检索、高清封面、TTML 动态歌词、MusicKit 完整播放与 30 秒试听。',
    configSchema: [
      {
        key: 'storefront',
        label: '商店区服 (Storefront)',
        type: 'select',
        options: [
          { value: 'auto', label: '自动 (中文/日文优先 TW，其它 US)' },
          { value: 'TW', label: '台湾 (TW)' },
          { value: 'HK', label: '香港 (HK)' },
          { value: 'US', label: '美国 (US)' },
          { value: 'JP', label: '日本 (JP)' },
          { value: 'CN', label: '中国大陆 (CN)' },
          { value: 'GB', label: '英国 (GB)' },
        ],
      },
      {
        key: 'mediaUserToken',
        label: 'Media User Token',
        type: 'password',
        placeholder: '登录后自动获取',
      },
      {
        key: 'developerToken',
        label: 'Developer Token',
        type: 'password',
        placeholder: '登录后自动获取',
      },
    ],
  },

  isConfigured() {
    return true;
  },

  getAccountSummary(config) {
    if (!hasAppleAuth(config)) return { loggedIn: false };
    const displayName =
      typeof config.accountName === 'string' && config.accountName.trim()
        ? config.accountName.trim()
        : 'Apple Music';
    const detail =
      typeof config.accountDetail === 'string' && config.accountDetail.trim()
        ? config.accountDetail.trim()
        : typeof config.storefront === 'string' && config.storefront !== 'auto'
          ? config.storefront.toUpperCase()
          : undefined;
    return { loggedIn: true, displayName, detail };
  },

  async verifyAccount(ctx: ProviderRuntimeContext) {
    if (!hasAppleAuth(ctx.config)) {
      return { loggedIn: false };
    }
    const { mediaUserToken, developerToken } = getAppleCredentials(ctx.config);
    const res = await fetch(
      'https://amp-api.music.apple.com/v1/me/storefront',
      {
        headers: {
          Authorization: `Bearer ${developerToken}`,
          'Media-User-Token': mediaUserToken,
          Origin: 'https://music.apple.com',
        },
        signal: ctx.signal,
      },
    );
    if (!res.ok) {
      return { loggedIn: false };
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: string; attributes?: { name?: string } }>;
    };
    const sf = json.data?.[0]?.id?.trim();
    return {
      loggedIn: true,
      displayName: 'Apple Music',
      detail: sf ? sf.toUpperCase() : undefined,
    };
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const loggedIn = hasAppleAuth(ctx.config);
    const configuredSf =
      ctx.config.storefront && ctx.config.storefront !== 'auto'
        ? ctx.config.storefront
        : typeof ctx.config.accountDetail === 'string' &&
            ctx.config.accountDetail.length === 2
          ? ctx.config.accountDetail
          : ctx.config.storefront;
    const storefront = resolveStorefront(query, configuredSf);
    const page = Math.max(1, opts?.page ?? 1);
    const pageSize = Math.min(limit, 50);
    const offset = (page - 1) * pageSize;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&country=${encodeURIComponent(storefront)}&limit=${pageSize}&offset=${offset}`;

    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) {
      throw new Error(`Apple Music search HTTP ${res.status}`);
    }

    const json = (await res.json()) as { results?: ITunesSong[] };
    const results = json.results ?? [];

    const items = results
      .filter((s) => s.trackId && s.trackName)
      .map((s): SourceVariant => {
        const cover = s.artworkUrl100
          ? s.artworkUrl100.replace('100x100bb', '600x600bb')
          : undefined;
        const artists = s.artistName
          ? s.artistName
              .split(/[,&]/)
              .map((a) => a.trim())
              .filter(Boolean)
          : ['Apple Music'];

        return {
          provider: 'apple',
          providerTrackId: String(s.trackId),
          title: s.trackName ?? 'Unknown',
          artists: artists.length > 0 ? artists : ['Apple Music'],
          album: s.collectionName || undefined,
          coverUrl: cover,
          durationMs: s.trackTimeMillis || undefined,
          playbackKind: loggedIn
            ? 'musickit'
            : s.previewUrl
              ? 'preview'
              : 'external',
          previewUrl: s.previewUrl || undefined,
          externalUrl: s.trackViewUrl || undefined,
          qualityLabel: loggedIn
            ? 'Apple Music'
            : s.previewUrl
              ? '30s AAC 试听'
              : 'Apple Music 直达',
          releaseDate: s.releaseDate ? s.releaseDate.slice(0, 10) : undefined,
          genres: s.primaryGenreName ? [s.primaryGenreName] : undefined,
          explicit: s.trackExplicitness === 'explicit',
          extra: {
            storefront,
            trackNumber: s.trackNumber,
            discNumber: s.discNumber,
          },
        };
      });

    return {
      items,
      hasMore: results.length >= pageSize,
    };
  },

  async getRecommendations(
    ctx: ProviderRuntimeContext,
    limit = 20,
  ): Promise<ProviderRecommendationShelf[]> {
    const { mediaUserToken, developerToken } = getAppleCredentials(ctx.config);
    if (!developerToken) return [];

    const sf = resolveAppleAmpStorefront(ctx.config);
    const res = await fetch(
      `https://amp-api.music.apple.com/v1/catalog/${encodeURIComponent(sf)}/charts?types=songs&limit=${limit}`,
      {
        headers: buildAppleAmpHeaders(developerToken, mediaUserToken),
        signal: ctx.signal,
      },
    );
    if (!res.ok) return [];

    const json = (await res.json()) as {
      results?: { songs?: Array<{ data?: AppleAmpSongItem[] }> };
    };
    const songs = json?.results?.songs?.[0]?.data ?? [];
    const loggedIn = Boolean(mediaUserToken && developerToken);

    const items = songs
      .slice(0, limit)
      .map((s) => mapAppleAmpSongToVariant(s, sf, loggedIn))
      .filter((x): x is SourceVariant => x !== null);

    return items.length > 0
      ? [{ id: 'apple_charts', title: `Apple Music 热门 (${sf.toUpperCase()})`, items }]
      : [];
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const { mediaUserToken, developerToken } = getAppleCredentials(ctx.config);
    const sf = resolveAppleAmpStorefront(ctx.config);
    const loggedIn = Boolean(mediaUserToken && developerToken);
    const limit = Math.min(Math.max(opts.limit, 1), 30);
    const seq = opts.cursor?.startsWith('apple_radio:')
      ? Number(opts.cursor.split(':')[1] ?? 0)
      : 0;

    // 1) Style or Seed discovery directly on Apple Music / iTunes
    if ((opts.style || opts.seedTrack) && appleMusicProvider.search) {
      const term = opts.style?.trim()
        ? opts.style.trim()
        : opts.seedTrack!.artists[0]?.trim() || opts.seedTrack!.title;
      if (term) {
        const sr = await appleMusicProvider.search(
          term,
          Math.max(limit, 25),
          ctx,
          { page: 1 + (seq % 4) },
        );
        const list = (Array.isArray(sr) ? sr : sr.items)
          .filter(
            (x) =>
              x.providerTrackId !== opts.seedTrack?.providerTrackId &&
              !opts.excludeProviderIds?.has(x.providerTrackId),
          )
          .sort(() => Math.random() - 0.5);
        if (list.length > 0) {
          return {
            items: list.slice(0, limit),
            nextCursor: `apple_radio:${seq + 1}`,
            reason: opts.style ? `风格 · ${opts.style}` : '相似发现',
          };
        }
      }
    }

    // 2) Authenticated Apple Music recent played tracks
    if (developerToken && loggedIn) {
      try {
        const recRes = await fetch(
          'https://amp-api.music.apple.com/v1/me/recent/played/tracks?limit=30',
          {
            headers: buildAppleAmpHeaders(developerToken, mediaUserToken),
            signal: ctx.signal,
          },
        );
        if (recRes.ok) {
          const json = (await recRes.json()) as { data?: AppleAmpSongItem[] };
          const items = (json.data ?? [])
            .map((s) => mapAppleAmpSongToVariant(s, sf, true))
            .filter((x): x is SourceVariant => x !== null)
            .filter((x) => !opts.excludeProviderIds?.has(x.providerTrackId))
            .sort(() => Math.random() - 0.5);
          if (items.length >= 4) {
            return {
              items: items.slice(0, limit),
              nextCursor: `apple_radio:${seq + 1}`,
              reason: '个人漫游',
            };
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    // 3) Curated mood/genre discovery fallback (no hot charts)
    const discoveryTerms = [
      'indie pop',
      'city pop',
      'r&b soul',
      'chill acoustic',
      'jazz lo-fi',
      'dream pop',
    ];
    const term =
      discoveryTerms[
        (seq + Math.floor(Math.random() * discoveryTerms.length)) %
          discoveryTerms.length
      ]!;
    if (appleMusicProvider.search) {
      const sr = await appleMusicProvider.search(term, Math.max(limit, 20), ctx);
      const list = (Array.isArray(sr) ? sr : sr.items)
        .filter((x) => !opts.excludeProviderIds?.has(x.providerTrackId))
        .sort(() => Math.random() - 0.5);
      return {
        items: list.slice(0, limit),
        nextCursor: `apple_radio:${seq + 1}`,
        reason: `风格 · ${term}`,
      };
    }

    return { items: [] };
  },

  async listUserPlaylists(
    ctx: ProviderRuntimeContext,
  ): Promise<CloudPlaylistSummary[]> {
    if (!hasAppleAuth(ctx.config)) return [];
    const { mediaUserToken, developerToken } = getAppleCredentials(ctx.config);
    const res = await fetch(
      'https://amp-api.music.apple.com/v1/me/library/playlists?limit=50',
      {
        headers: buildAppleAmpHeaders(developerToken, mediaUserToken),
        signal: ctx.signal,
      },
    );
    if (!res.ok) return [];

    const json = (await res.json()) as {
      data?: Array<{
        id?: string;
        attributes?: {
          name?: string;
          artwork?: { url?: string };
        };
      }>;
    };

    const playlists: CloudPlaylistSummary[] = [
      {
        id: '__library_songs__',
        provider: 'apple',
        title: '资料库歌曲',
        subtitle: 'Apple Music 资料库',
      },
    ];

    for (const item of json.data ?? []) {
      const id = item.id?.trim();
      const title = item.attributes?.name?.trim();
      if (!id || !title) continue;
      const coverUrl = item.attributes?.artwork?.url
        ? item.attributes.artwork.url.replace('{w}x{h}', '500x500')
        : undefined;
      playlists.push({
        id,
        provider: 'apple',
        title,
        ...(coverUrl ? { coverUrl } : {}),
      });
    }

    return playlists;
  },

  async getUserPlaylistTracks(
    playlistId: string,
    ctx: ProviderRuntimeContext,
    opts?: { page?: number; limit?: number; cursor?: string },
  ): Promise<ProviderCloudPlaylistTracksResult> {
    if (!hasAppleAuth(ctx.config)) {
      return { items: [], hasMore: false };
    }
    const { mediaUserToken, developerToken } = getAppleCredentials(ctx.config);
    const sf = resolveAppleAmpStorefront(ctx.config);
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 100);
    const page = Math.max(1, opts?.page ?? 1);
    const offset = (page - 1) * limit;

    const endpoint =
      playlistId === '__library_songs__'
        ? `https://amp-api.music.apple.com/v1/me/library/songs?limit=${limit}&offset=${offset}`
        : `https://amp-api.music.apple.com/v1/me/library/playlists/${encodeURIComponent(playlistId)}/tracks?limit=${limit}&offset=${offset}`;

    const res = await fetch(endpoint, {
      headers: buildAppleAmpHeaders(developerToken, mediaUserToken),
      signal: ctx.signal,
    });
    if (!res.ok) {
      throw new Error(`Apple Music playlist HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      data?: AppleAmpSongItem[];
      next?: string;
    };

    const items = (json.data ?? [])
      .map((s) => mapAppleAmpSongToVariant(s, sf, true))
      .filter((x): x is SourceVariant => x !== null);

    return {
      items,
      hasMore: Boolean(json.next),
    };
  },

  async getLyrics(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    if (!hasAppleAuth(ctx.config) || !variant?.providerTrackId) return [];
    const { mediaUserToken, developerToken } = getAppleCredentials(ctx.config);
    const rawSf =
      (typeof variant.extra?.storefront === 'string' &&
        variant.extra.storefront) ||
      (typeof ctx.config.accountDetail === 'string' &&
        ctx.config.accountDetail) ||
      (typeof ctx.config.storefront === 'string' &&
      ctx.config.storefront !== 'auto'
        ? ctx.config.storefront
        : 'us');
    const sf = rawSf.toLowerCase();

    try {
      const res = await fetch(
        `https://amp-api.music.apple.com/v1/catalog/${encodeURIComponent(sf)}/songs/${encodeURIComponent(variant.providerTrackId)}/lyrics`,
        {
          headers: {
            Authorization: `Bearer ${developerToken}`,
            'Media-User-Token': mediaUserToken,
            Origin: 'https://music.apple.com',
          },
          signal: ctx.signal,
        },
      );
      if (!res.ok) return [];
      const json = (await res.json()) as {
        data?: Array<{ attributes?: { ttml?: string } }>;
      };
      const ttml = json.data?.[0]?.attributes?.ttml;
      if (!ttml) return [];

      const lines = parseAppleTtmlLyrics(ttml);
      if (lines.length === 0) return [];
      const synced = lines.some((l) => l.timeMs !== undefined);
      const hasTranslation = lines.some((l) => Boolean(l.translation));

      return [
        {
          id: `apple_${variant.providerTrackId}`,
          provider: 'apple',
          providerLabel: hasTranslation ? 'Apple Music · 双语' : 'Apple Music',
          sourceTrackId: variant.providerTrackId,
          synced,
          offsetMs: 0,
          hasTranslation,
          hasRomaji: false,
          lines,
          rawOriginal: ttml,
        },
      ];
    } catch {
      return [];
    }
  },

  async getMetadata(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
  ): Promise<ProviderMetadataResult | null> {
    if (!variant) return null;
    return {
      releaseDate: variant.releaseDate,
      genres: variant.genres,
      explicit: variant.explicit,
    };
  },

  async healthCheck(ctx) {
    const res = await fetch(
      'https://itunes.apple.com/search?term=queen&media=music&entity=song&limit=1',
      { signal: ctx.signal },
    );
    const acc = await this.verifyAccount?.(ctx);
    return {
      ok: res.ok,
      message: acc?.loggedIn
        ? `Apple Music 已登录 (${acc.detail || '已认证'})`
        : res.ok
          ? 'Apple Music iTunes API 正常'
          : `HTTP ${res.status}`,
    };
  },
};
