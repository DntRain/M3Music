import {
  mergeLyricLayers,
  type CanonicalTrack,
  type LyricBundle,
  type SourceVariant,
  type TrackComment,
} from '@m3/shared';
import {
  DEFAULT_USER_AGENT,
  type MusicProvider,
  type ProviderRadioFeedResult,
  type ProviderRadioOptions,
  type ProviderRuntimeContext,
  type ProviderSearchOptions,
  type ProviderSearchPageResult,
} from './base.js';

const NETEASE_HEADERS = {
  Referer: 'https://music.163.com/',
  'User-Agent': DEFAULT_USER_AGENT,
};

const NETEASE_PLACEHOLDER_ID = '5639395138885805';

interface NetEaseSong {
  id?: number;
  name?: string;
  duration?: number;
  artists?: Array<{ name?: string }>;
  album?: { name?: string; picUrl?: string };
}

interface NetEaseCommentRaw {
  commentId?: number;
  content?: string;
  likedCount?: number;
  timeStr?: string;
  ipLocation?: { location?: string };
  user?: { nickname?: string; avatarUrl?: string };
}

export const neteaseProvider: MusicProvider = {
  manifest: {
    id: 'netease',
    name: '网易云音乐',
    shortName: '网易云',
    category: 'cn',
    capabilities: ['search', 'lyrics', 'comments'],
    requiresConfig: false,
    defaultEnabled: true,
    accentColor: '#e11d48',
    description:
      '聚合网易云歌曲检索、原词/中文翻译/罗马音三层同步歌词与经典云村热评。',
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
    const offset = (page - 1) * limit;
    const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=${limit}&offset=${offset}`;
    const res = await fetch(url, {
      headers: NETEASE_HEADERS,
      signal: ctx.signal,
    });
    if (!res.ok) {
      throw new Error(`NetEase search HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      result?: { songs?: NetEaseSong[] };
    };
    const songs = json?.result?.songs ?? [];

    const items = songs
      .filter((s) => s.id && s.name)
      .map((s): SourceVariant => {
        const pic = s.album?.picUrl;
        const cleanPic =
          pic && !pic.includes(NETEASE_PLACEHOLDER_ID)
            ? pic.replace(/^http:\/\//, 'https://')
            : undefined;
        const artists =
          s.artists?.map((a) => a.name?.trim() ?? '').filter(Boolean) ?? [];

        return {
          provider: 'netease',
          providerTrackId: String(s.id),
          title: s.name ?? '未知歌曲',
          artists: artists.length > 0 ? artists : ['未知艺人'],
          album: s.album?.name?.trim() || undefined,
          coverUrl: cleanPic,
          durationMs: s.duration || undefined,
          playbackKind: 'external',
          externalUrl: `https://music.163.com/#/song?id=${s.id}`,
        };
      });

    return {
      items,
      hasMore: songs.length >= limit,
    };
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const limit = Math.min(Math.max(opts.limit, 1), 25);

    const mapNetEaseSong = (s: NetEaseSong): SourceVariant | null => {
      if (!s.id || !s.name) return null;
      const pic = s.album?.picUrl;
      const cleanPic =
        pic && !pic.includes(NETEASE_PLACEHOLDER_ID)
          ? pic.replace(/^http:\/\//, 'https://')
          : undefined;
      const artists =
        s.artists?.map((a) => a.name?.trim() ?? '').filter(Boolean) ?? [];
      return {
        provider: 'netease',
        providerTrackId: String(s.id),
        title: s.name,
        artists: artists.length > 0 ? artists : ['未知艺人'],
        album: s.album?.name?.trim() || undefined,
        coverUrl: cleanPic,
        durationMs: s.duration || undefined,
        playbackKind: 'external',
        externalUrl: `https://music.163.com/#/song?id=${s.id}`,
        qualityLabel: '网易云推荐',
      };
    };

    const fetchSimiSongs = async (songId: string): Promise<SourceVariant[]> => {
      const res = await fetch(
        `https://music.163.com/api/v1/discovery/simiSong?songid=${encodeURIComponent(songId)}&limit=${Math.max(limit, 15)}`,
        { headers: NETEASE_HEADERS, signal: ctx.signal },
      );
      if (!res.ok) return [];
      const json = (await res.json()) as { songs?: NetEaseSong[] };
      return (json.songs ?? [])
        .map(mapNetEaseSong)
        .filter((x): x is SourceVariant => x !== null);
    };

    // 1) Style-based roaming -> search style tracks, then chain simiSong
    if (opts.style && !opts.cursor && neteaseProvider.search) {
      const styleQuery = opts.style.trim();
      if (styleQuery) {
        try {
          const sr = await neteaseProvider.search(styleQuery, 15, ctx);
          const list = (Array.isArray(sr) ? sr : sr.items)
            .filter((s) => !opts.excludeProviderIds?.has(s.providerTrackId))
            .sort(() => Math.random() - 0.5);
          if (list.length > 0) {
            const anchor = list[0]!;
            const simi = await fetchSimiSongs(anchor.providerTrackId);
            const seen = new Set<string>();
            const merged: SourceVariant[] = [];
            for (const item of [...simi, ...list]) {
              if (seen.has(item.providerTrackId)) continue;
              seen.add(item.providerTrackId);
              merged.push(item);
            }
            const nextSeed = merged[merged.length - 1]?.providerTrackId;
            return {
              items: merged.slice(0, limit),
              ...(nextSeed ? { nextCursor: `ncm_simi:${nextSeed}` } : {}),
              reason: `风格 · ${styleQuery}`,
            };
          }
        } catch (err) {
          if (ctx.signal?.aborted) throw err;
        }
      }
    }

    // 2) Seed-based or cursor-chained similar song roaming
    let seedId: string | undefined;
    if (opts.cursor?.startsWith('ncm_simi:')) {
      seedId = opts.cursor.slice('ncm_simi:'.length).trim() || undefined;
    } else if (opts.seedTrack) {
      if (
        opts.seedTrack.provider === 'netease' &&
        opts.seedTrack.providerTrackId
      ) {
        seedId = opts.seedTrack.providerTrackId;
      } else if (neteaseProvider.search) {
        const q = `${opts.seedTrack.title} ${opts.seedTrack.artists[0] ?? ''}`.trim();
        if (q) {
          try {
            const sr = await neteaseProvider.search(q, 3, ctx);
            const list = Array.isArray(sr) ? sr : sr.items;
            seedId = list[0]?.providerTrackId;
          } catch {
            // fallback below
          }
        }
      }
    }

    if (seedId) {
      const simi = await fetchSimiSongs(seedId);
      const fresh = simi.filter(
        (s) =>
          s.providerTrackId !== seedId &&
          !opts.excludeProviderIds?.has(s.providerTrackId),
      );
      const chosen = (fresh.length > 0 ? fresh : simi).sort(
        () => Math.random() - 0.5,
      );
      if (chosen.length > 0) {
        const nextSeed = chosen[chosen.length - 1]!.providerTrackId;
        return {
          items: chosen.slice(0, limit),
          nextCursor: `ncm_simi:${nextSeed}`,
          reason: opts.style ? `风格 · ${opts.style}` : '相似漫游',
        };
      }
    }

    // 3) Last-resort personalized discovery fallback
    const res = await fetch(
      'https://music.163.com/api/personalized/newsong?limit=30',
      { headers: NETEASE_HEADERS, signal: ctx.signal },
    );
    if (!res.ok) return { items: [] };
    const json = (await res.json()) as {
      result?: Array<{
        id?: number;
        name?: string;
        picUrl?: string;
        song?: NetEaseSong;
      }>;
    };

    const pool: SourceVariant[] = [];
    for (const entry of json.result ?? []) {
      const song: NetEaseSong = {
        ...(entry.song ?? {}),
        id: entry.song?.id ?? entry.id,
        name: entry.song?.name ?? entry.name,
        album: {
          ...(entry.song?.album ?? {}),
          picUrl: entry.song?.album?.picUrl ?? entry.picUrl,
        },
      };
      const mapped = mapNetEaseSong(song);
      if (mapped) pool.push(mapped);
    }

    const shuffled = pool.sort(() => Math.random() - 0.5);
    let finalItems = shuffled;

    // Expand with simiSong from a random pick so subsequent refreshes feel diverse
    if (shuffled.length > 0) {
      const anchor = shuffled[0]!;
      try {
        const simi = await fetchSimiSongs(anchor.providerTrackId);
        if (simi.length > 0) {
          const seen = new Set(simi.map((s) => s.providerTrackId));
          finalItems = [
            ...simi,
            ...shuffled.filter((s) => !seen.has(s.providerTrackId)),
          ].sort(() => Math.random() - 0.5);
        }
      } catch {
        // keep personalized newsong list
      }
    }

    const nextSeed = finalItems[0]?.providerTrackId;
    return {
      items: finalItems.slice(0, limit),
      ...(nextSeed ? { nextCursor: `ncm_simi:${nextSeed}` } : {}),
      reason: '网易云精选漫游',
    };
  },

  async getLyrics(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    const id = variant?.providerTrackId;
    if (!id) return [];

    const url = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=1&tv=1&rv=1`;
    const res = await fetch(url, {
      headers: NETEASE_HEADERS,
      signal: ctx.signal,
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      lrc?: { lyric?: string };
      tlyric?: { lyric?: string };
      romalrc?: { lyric?: string };
    };

    const orig = json.lrc?.lyric?.trim();
    if (!orig) return [];

    const merged = mergeLyricLayers(
      orig,
      json.tlyric?.lyric,
      json.romalrc?.lyric,
    );
    if (merged.lines.length === 0) return [];

    const layers: string[] = [];
    if (merged.hasTranslation) layers.push('译');
    if (merged.hasRomaji) layers.push('罗马音');

    return [
      {
        id: `netease_${id}`,
        provider: 'netease',
        providerLabel:
          layers.length > 0 ? `网易云 · 原+${layers.join('+')}` : '网易云音乐',
        sourceTrackId: id,
        synced: merged.synced,
        offsetMs: merged.offsetMs,
        hasTranslation: merged.hasTranslation,
        hasRomaji: merged.hasRomaji,
        lines: merged.lines,
        rawOriginal: orig,
        rawTranslation: json.tlyric?.lyric || undefined,
        rawRomaji: json.romalrc?.lyric || undefined,
      },
    ];
  },

  async getComments(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<TrackComment[]> {
    const id = variant?.providerTrackId;
    if (!id) return [];

    const url = `https://music.163.com/api/v1/resource/comments/R_SO_4_${encodeURIComponent(id)}?limit=15&offset=0`;
    const res = await fetch(url, {
      headers: NETEASE_HEADERS,
      signal: ctx.signal,
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      hotComments?: NetEaseCommentRaw[];
      comments?: NetEaseCommentRaw[];
    };

    const hot = (json.hotComments ?? []).map((c) => ({ ...c, _hot: true }));
    const normal =
      hot.length >= 5
        ? []
        : (json.comments ?? []).slice(0, 8).map((c) => ({ ...c, _hot: false }));

    return [...hot, ...normal]
      .filter((c) => c.content?.trim())
      .map((c): TrackComment => ({
        id: `ne_${c.commentId ?? Math.random().toString(36).slice(2)}`,
        provider: 'netease',
        author: c.user?.nickname?.trim() || '云村听友',
        avatarUrl: c.user?.avatarUrl?.replace(/^http:\/\//, 'https://'),
        content: c.content!.trim(),
        likedCount: Number(c.likedCount ?? 0),
        createdAt: c.timeStr || undefined,
        location: c.ipLocation?.location || undefined,
        isHot: c._hot,
      }));
  },

  async healthCheck(ctx) {
    const res = await fetch(
      'https://music.163.com/api/search/get/web?s=test&type=1&limit=1',
      { headers: NETEASE_HEADERS, signal: ctx.signal },
    );
    return {
      ok: res.ok,
      message: res.ok ? '网易云接口正常' : `HTTP ${res.status}`,
    };
  },
};
