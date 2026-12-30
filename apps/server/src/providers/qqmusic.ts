import { z } from 'zod';
import {
  mergeLyricLayers,
  type CanonicalTrack,
  type CloudPlaylistSummary,
  type LyricBundle,
  type QQPersonalFeed,
  type SourceVariant,
} from '@m3/shared';
import {
  DEFAULT_USER_AGENT,
  type MusicProvider,
  type ProviderCloudPlaylistTracksResult,
  type ProviderMetadataResult,
  type ProviderRadioFeedResult,
  type ProviderRadioOptions,
  type ProviderRecommendationShelf,
  type ProviderRuntimeContext,
  type ProviderSearchOptions,
  type ProviderSearchPageResult,
} from './base.js';
import { extractCookieValue } from './ytmusic.js';

interface QQSmartboxSong {
  mid?: string;
  id?: string;
  name?: string;
  singer?: string;
}

interface QQMusicuSong {
  mid?: string;
  name?: string;
  title?: string;
  interval?: number;
  time_public?: string;
  singer?: Array<{ name?: string }>;
  album?: { name?: string; mid?: string };
}

interface QQDetailInfoEntry {
  title?: string;
  content?: Array<{ value?: string; name?: string }>;
}

interface QQSongDetailData {
  track_info?: {
    mid?: string;
    name?: string;
    interval?: number;
    time_public?: string;
    singer?: Array<{ name?: string }>;
    album?: { name?: string; mid?: string };
  };
  info?: Record<string, QQDetailInfoEntry>;
}

interface CachedQQStream {
  url: string;
  mimeType: string;
  expiresAt: number;
}

const qqStreamCache = new Map<string, CachedQQStream>();

interface CachedQQPlaylist {
  items: SourceVariant[];
  title?: string;
  coverUrl?: string;
  expiresAt: number;
}

const qqPlaylistTracksCache = new Map<string, CachedQQPlaylist>();

function normalizeQQCoverUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed.replace(/^http:\/\//, 'https://');
}

const QQ_HEADERS = {
  Referer: 'https://y.qq.com/',
  'User-Agent': DEFAULT_USER_AGENT,
};

function getQQCookie(config: Record<string, unknown>): string {
  return typeof config.cookie === 'string' ? config.cookie.trim() : '';
}

export function extractQQUin(cookie: string, configuredUin?: unknown): string {
  if (typeof configuredUin === 'string' && configuredUin.trim()) {
    return configuredUin.trim().replace(/^o0*(?=\d)/i, '');
  }
  const raw =
    extractCookieValue(cookie, 'uin') ||
    extractCookieValue(cookie, 'p_uin') ||
    extractCookieValue(cookie, 'wxuin') ||
    '';
  const cleaned = raw.trim().replace(/^o0*(?=\d)/i, '');
  return cleaned;
}

export function qqPersonalKey(config: Record<string, unknown>): string {
  const saved = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  return saved || process.env.QQMUSIC_API_KEY?.trim() || '';
}

export function hasQQAuth(config: Record<string, unknown>): boolean {
  const cookie = getQQCookie(config);
  if (!cookie) return false;
  return Boolean(
    extractCookieValue(cookie, 'qm_keyst') ||
      extractCookieValue(cookie, 'qqmusic_key'),
  );
}

function detectQQMime(purl: string): string {
  const lower = purl.toLowerCase();
  if (lower.includes('.flac')) return 'audio/flac';
  if (lower.includes('.mp3')) return 'audio/mpeg';
  if (lower.includes('.ogg')) return 'audio/ogg';
  return 'audio/mp4';
}

export async function resolveQQStreamUrl(
  mid: string,
  config: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<
  { url: string; mimeType: string } | { error: string; status: number }
> {
  const cookie = getQQCookie(config);
  const hasAuth = hasQQAuth(config);
  const uin = extractQQUin(cookie, config.uin) || '0';
  const keyst =
    extractCookieValue(cookie, 'qm_keyst') ||
    extractCookieValue(cookie, 'qqmusic_key') ||
    undefined;

  const cacheKey = `${mid}:${uin}:${hasAuth ? 1 : 0}`;
  const cached = qqStreamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: cached.url, mimeType: cached.mimeType };
  }

  const requestVkey = async (filename?: string[]) => {
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
        ...QQ_HEADERS,
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify({
        req_0: {
          module: 'vkey.GetVkeyServer',
          method: 'CgiGetVkey',
          param: {
            guid: '10000',
            songmid: [mid],
            songtype: [0],
            uin,
            loginflag: 1,
            platform: '20',
            ...(filename ? { filename } : {}),
          },
        },
        comm: {
          uin,
          format: 'json',
          ct: 24,
          cv: 0,
          ...(keyst ? { authst: keyst } : {}),
        },
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`QQ Vkey HTTP ${res.status}`);
    }
    return (await res.json()) as {
      req_0?: {
        code?: number;
        data?: {
          sip?: string[];
          midurlinfo?: Array<{ purl?: string; result?: number }>;
        };
      };
    };
  };

  let vkeyJson = await requestVkey();
  let info = vkeyJson?.req_0?.data?.midurlinfo?.[0];
  let purl = info?.purl?.trim() || '';

  if (!purl && hasAuth) {
    vkeyJson = await requestVkey([`C400${mid}.m4a`]);
    info = vkeyJson?.req_0?.data?.midurlinfo?.[0];
    purl = info?.purl?.trim() || '';
  }

  if (!purl) {
    return {
      error: hasAuth
        ? '该曲目需对应 QQ 音乐会员/数字专辑权限'
        : '请先在设置中登录 QQ 音乐账号',
      status: 403,
    };
  }

  const sipList = vkeyJson?.req_0?.data?.sip ?? [];
  const preferredSip =
    sipList.find((s) => s.includes('stream.qqmusic.qq.com')) ||
    sipList[0] ||
    'https://ws.stream.qqmusic.qq.com/';
  const baseUrl = preferredSip.replace(/^http:\/\//i, 'https://');
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const normalizedPurl = purl.startsWith('/') ? purl.slice(1) : purl;
  const fullUrl = `${normalizedBase}${normalizedPurl}`;
  const mimeType = detectQQMime(normalizedPurl);

  qqStreamCache.set(cacheKey, {
    url: fullUrl,
    mimeType,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });

  return { url: fullUrl, mimeType };
}

async function fetchQQSongDetail(
  mid: string,
  ctx: ProviderRuntimeContext,
): Promise<QQSongDetailData | null> {
  const cacheKey = `qq:detail:${mid}`;
  const cached = ctx.db.getCache<QQSongDetailData>(cacheKey);
  if (cached) return cached;

  const cookie = getQQCookie(ctx.config);
  const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      ...QQ_HEADERS,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify({
      songinfo: {
        method: 'get_song_detail_yqq',
        module: 'music.pf_song_detail_svr',
        param: { song_mid: mid },
      },
    }),
    signal: ctx.signal,
  });

  if (!res.ok) return null;
  const data = (await res.json()) as {
    songinfo?: { code?: number; data?: QQSongDetailData };
  };
  const detail = data?.songinfo?.data;
  if (!detail?.track_info) return null;

  ctx.db.setCache(cacheKey, detail, 6 * 60 * 60 * 1000);
  return detail;
}

function extractInfoValues(entry?: QQDetailInfoEntry): string[] {
  if (!entry?.content || !Array.isArray(entry.content)) return [];
  return entry.content
    .map((c) => (c.value ?? c.name ?? '').trim())
    .filter(Boolean);
}

function mapQQSongInfoToVariant(
  song: QQMusicuSong,
  loggedIn: boolean,
): SourceVariant | null {
  const mid = song.mid?.trim();
  const title = (song.name ?? song.title ?? '').trim();
  if (!mid || !title) return null;

  const albumMid = song.album?.mid?.trim();
  const artists =
    song.singer?.map((s) => s.name?.trim() ?? '').filter(Boolean) ?? [];

  return {
    provider: 'qqmusic',
    providerTrackId: mid,
    title,
    artists: artists.length > 0 ? artists : ['未知艺人'],
    album: song.album?.name?.trim() || undefined,
    coverUrl: albumMid
      ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
      : undefined,
    durationMs:
      typeof song.interval === 'number' && song.interval > 0
        ? song.interval * 1000
        : undefined,
    playbackKind: loggedIn ? 'direct' : 'external',
    streamUrl: `/api/stream/qqmusic/${encodeURIComponent(mid)}`,
    externalUrl: `https://y.qq.com/n/ryqq/songDetail/${mid}`,
    qualityLabel: loggedIn ? 'QQ 音频' : undefined,
    releaseDate: song.time_public?.trim() || undefined,
  };
}

async function postQQMusicu(
  payload: unknown,
  cookie?: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  return fetchImpl('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      ...QQ_HEADERS,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  });
}

const songSchema = z.object({
  songMid: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  songName: z.string().trim().min(1),
  singerName: z.string().nullish(),
  albumName: z.string().nullish(),
  albumImageUrl: z.string().nullish(),
});

const endpoints = { daily: '/discover/daily-mix', radio: '/discover/radio' } as const;

export async function requestQQSkill(
  path: typeof endpoints[QQPersonalFeed] | '/discover/search' | '/discover/ai-playlists' |
    '/playlists/detail' | '/assistant/ai_interpretation' | '/me/report',
  params: Record<string, unknown>,
  key: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = AbortSignal.timeout(path === '/assistant/ai_interpretation' ? 35_000 : 6500);
  const res = await fetchImpl('https://a.y.qq.com' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ params, comm: { skill_version: '0.0.5' } }),
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => null);
  if (res?.status === 401 || res?.status === 403) {
    throw new Error('QQ音乐授权失败，请在音源设置中检查个性化推荐密钥。');
  }
  signal?.throwIfAborted();
  if (!res?.ok) throw new Error('暂时无法连接 QQ音乐，请稍后重试。');
  return res;
}

export async function fetchQQDiscovery(
  request: QQPersonalFeed | { keyword: string; page: number },
  key: string,
  loggedIn: boolean,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ items: SourceVariant[]; hasMore: boolean }> {
  const search = typeof request === 'object';
  const path = search ? '/discover/search' : endpoints[request];
  const params = search ? { ...request, type: '0' } : {};
  const res = await requestQQSkill(path, params, key, fetchImpl, signal);
  const data = await res.json().catch(() => null);
  const list = search ? data?.songs : data?.songlist;
  if (!Array.isArray(list) || Number(data.ret ?? 0) || Number(data.sub_ret ?? 0)) {
    throw new Error('暂时无法获取 QQ音乐个性化推荐，请稍后重试。');
  }

  const items = await qqSkillSongs(list, loggedIn, fetchImpl, signal);
  return { items, hasMore: Boolean(data.hasMore) };
}

export async function qqSkillSongs(
  list: unknown[], loggedIn: boolean, fetchImpl: typeof fetch, signal?: AbortSignal,
): Promise<SourceVariant[]> {
  // Only copy metadata. Never forward deep links, playback URLs or raw errors.
  const songs = new Map<string, z.infer<typeof songSchema>>();
  for (const entry of list.slice(0, 30)) {
    const parsed = songSchema.safeParse(entry);
    if (parsed.success) songs.set(parsed.data.songMid, parsed.data);
  }
  if (!songs.size) throw new Error('QQ音乐暂时没有返回推荐歌曲。');
  const variants = await enrichQQFeed([...songs.values()].map((song) => ({
    mid: song.songMid,
    name: song.songName,
    singer: song.singerName?.split(/[/、,]/).map((name) => ({ name })),
    album: { name: song.albumName ?? undefined },
  })), loggedIn, fetchImpl, signal);

  for (const variant of variants) {
    const cover = songs.get(variant.providerTrackId)?.albumImageUrl;
    if (!variant.coverUrl && cover && /^https:\/\/y\.gtimg\.cn\//i.test(cover)) {
      variant.coverUrl = cover;
    }
  }
  return variants;
}

// The personal feeds omit durations. Batch public metadata lookups without sending
// the Skills token or the user's playback cookie to the metadata endpoint.
async function enrichQQFeed(
  songs: QQMusicuSong[],
  loggedIn: boolean,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<SourceVariant[]> {
  const batches = [];
  for (let i = 0; i < songs.length; i += 10) batches.push(songs.slice(i, i + 10));
  const results = await Promise.all(batches.map(async (batch) => {
    const payload = Object.fromEntries(batch.map(({ mid }, i) => [`s${i}`, {
      method: 'get_song_detail_yqq',
      module: 'music.pf_song_detail_svr',
      param: { song_mid: mid },
    }]));
    let details: Record<string, { data?: QQSongDetailData }> = {};
    try {
      const timeout = AbortSignal.timeout(3000);
      const res = await postQQMusicu(payload, undefined,
        signal ? AbortSignal.any([signal, timeout]) : timeout, fetchImpl);
      if (res.ok) details = await res.json();
    } catch {
      // The original entries remain usable if the metadata service is slow.
    }
    return batch.map((song, i) => {
      const info = details?.[`s${i}`]?.data?.track_info;
      if (info?.mid === song.mid && info?.name) {
        return mapQQSongInfoToVariant(info, loggedIn);
      }
      return mapQQSongInfoToVariant(song, loggedIn);
    });
  }));
  return results.flat().filter((s): s is SourceVariant => s !== null);
}

async function searchQQSmartboxFallback(
  query: string,
  limit: number,
  ctx: ProviderRuntimeContext,
  loggedIn: boolean,
): Promise<SourceVariant[]> {
  const cookie = getQQCookie(ctx.config);
  const url = `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(query)}&format=json`;
  const res = await fetch(url, {
    headers: {
      ...QQ_HEADERS,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    signal: ctx.signal,
  });
  if (!res.ok) {
    throw new Error(`QQ Music smartbox HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    data?: { song?: { itemlist?: QQSmartboxSong[] } };
  };
  const items = (json?.data?.song?.itemlist ?? []).slice(0, Math.min(limit, 6));

  const enriched = await Promise.all(
    items.map(async (item): Promise<SourceVariant | null> => {
      const mid = item.mid?.trim();
      if (!mid) return null;

      let detail: QQSongDetailData | null = null;
      try {
        detail = await fetchQQSongDetail(mid, ctx);
      } catch {
        detail = null;
      }

      const ti = detail?.track_info;
      const albumMid = ti?.album?.mid?.trim();
      const artists =
        ti?.singer?.map((s) => s.name?.trim() ?? '').filter(Boolean) ??
        (item.singer
          ? item.singer
              .split(/[/、,]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : ['未知艺人']);

      const genres = extractInfoValues(detail?.info?.genre);

      return {
        provider: 'qqmusic',
        providerTrackId: mid,
        title: ti?.name?.trim() || item.name?.trim() || '未知歌曲',
        artists,
        album: ti?.album?.name?.trim() || undefined,
        coverUrl: albumMid
          ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
          : undefined,
        durationMs:
          typeof ti?.interval === 'number' && ti.interval > 0
            ? ti.interval * 1000
            : undefined,
        playbackKind: loggedIn ? 'direct' : 'external',
        streamUrl: `/api/stream/qqmusic/${encodeURIComponent(mid)}`,
        externalUrl: `https://y.qq.com/n/ryqq/songDetail/${mid}`,
        qualityLabel: loggedIn ? 'QQ 音频' : undefined,
        releaseDate: ti?.time_public?.trim() || undefined,
        genres: genres.length > 0 ? genres : undefined,
      };
    }),
  );

  return enriched.filter((x): x is SourceVariant => x !== null);
}

export const qqMusicProvider: MusicProvider = {
  manifest: {
    id: 'qqmusic',
    name: 'QQ音乐',
    shortName: 'QQ',
    category: 'cn',
    capabilities: ['search', 'stream', 'lyrics', 'metadata'],
    requiresConfig: false,
    supportsLogin: true,
    defaultEnabled: true,
    accentColor: '#22c55e',
    description:
      '聚合 QQ音乐曲库搜索、逐行/翻译歌词、唱片公司信息与登录态直出播放。',
    configSchema: [
      {
        key: 'apiKey',
        label: 'QQ音乐个性化推荐 API Key',
        type: 'password',
        placeholder: 'qmk-…',
      },
      {
        key: 'cookie',
        label: 'QQ音乐 Cookie',
        type: 'password',
        placeholder: 'uin=...; qm_keyst=...',
      },
      {
        key: 'uin',
        label: 'QQ / UIN (可选)',
        type: 'text',
        placeholder: '自动从 Cookie 提取',
      },
    ],
  },

  isConfigured() {
    return true;
  },

  getAccountSummary(config) {
    const hasPersonalRecommendations = Boolean(qqPersonalKey(config));
    if (!hasQQAuth(config)) return { loggedIn: false, hasPersonalRecommendations };
    const uin = extractQQUin(getQQCookie(config), config.uin);
    const displayName =
      typeof config.accountName === 'string' && config.accountName.trim()
        ? config.accountName.trim()
        : uin
          ? `QQ ${uin}`
          : 'QQ音乐';
    const detail =
      typeof config.accountDetail === 'string' && config.accountDetail.trim()
        ? config.accountDetail.trim()
        : undefined;
    return { loggedIn: true, displayName, detail, hasPersonalRecommendations };
  },

  async verifyAccount(ctx: ProviderRuntimeContext) {
    if (!hasQQAuth(ctx.config)) {
      return { loggedIn: false };
    }
    const cookie = getQQCookie(ctx.config);
    const uin = extractQQUin(cookie, ctx.config.uin);

    if (uin) {
      try {
        const res = await fetch(
          `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&reqfrom=1&userid=${encodeURIComponent(uin)}&format=json`,
          {
            headers: {
              ...QQ_HEADERS,
              Cookie: cookie,
            },
            signal: ctx.signal,
          },
        );
        if (res.ok) {
          const json = (await res.json()) as {
            code?: number;
            data?: { creator?: { nick?: string } };
          };
          const nick = json.data?.creator?.nick?.trim();
          if (nick) {
            return {
              loggedIn: true,
              displayName: nick,
              detail: uin,
            };
          }
        }
      } catch {
        // fall back to cookie presence
      }
    }

    return {
      loggedIn: true,
      displayName: uin ? `QQ ${uin}` : 'QQ音乐',
    };
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const cookie = getQQCookie(ctx.config);
    const loggedIn = hasQQAuth(ctx.config);
    const page = Math.max(1, opts?.page ?? 1);

    try {
      const res = await postQQMusicu(
        {
          req: {
            module: 'music.search.SearchCgiService',
            method: 'DoSearchForQQMusicDesktop',
            param: {
              query,
              search_type: 0,
              num_per_page: limit,
              page_num: page,
            },
          },
        },
        cookie,
        ctx.signal,
      );

      if (res.ok) {
        const json = (await res.json()) as {
          req?: {
            code?: number;
            data?: {
              meta?: { sum?: number; totalnum?: number };
              body?: { song?: { list?: QQMusicuSong[] } };
            };
          };
        };

        if (json?.req?.code === 0) {
          const list = json.req.data?.body?.song?.list ?? [];
          const total =
            json.req.data?.meta?.sum ?? json.req.data?.meta?.totalnum ?? 0;
          const items = list
            .map((song) => mapQQSongInfoToVariant(song, loggedIn))
            .filter((x): x is SourceVariant => x !== null);
          const hasMore =
            items.length >= limit && (total ? page * limit < total : true);
          return { items, hasMore };
        }
      }
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
    }

    if (page === 1) {
      const fallback = await searchQQSmartboxFallback(
        query,
        limit,
        ctx,
        loggedIn,
      );
      return { items: fallback, hasMore: false };
    }
    return { items: [], hasMore: false };
  },

  async getRecommendations(
    ctx: ProviderRuntimeContext,
    limit = 20,
  ): Promise<ProviderRecommendationShelf[]> {
    const cookie = getQQCookie(ctx.config);
    const loggedIn = hasQQAuth(ctx.config);
    const toplists = [
      { topId: 26, id: 'qq_hot', title: 'QQ 热歌榜' },
      { topId: 27, id: 'qq_new', title: 'QQ 新歌榜' },
    ];

    const settled = await Promise.all(
      toplists.map(async ({ topId, id, title }) => {
        try {
          const res = await postQQMusicu(
            {
              req: {
                module: 'musicToplist.ToplistInfoServer',
                method: 'GetDetail',
                param: { topId, offset: 0, num: limit },
              },
            },
            cookie,
            ctx.signal,
          );
          if (!res.ok) return null;
          const json = (await res.json()) as {
            req?: {
              code?: number;
              data?: { songInfoList?: QQMusicuSong[] };
            };
          };
          const songs = json?.req?.data?.songInfoList ?? [];
          const items = songs
            .slice(0, limit)
            .map((song) => mapQQSongInfoToVariant(song, loggedIn))
            .filter((x): x is SourceVariant => x !== null);
          return items.length > 0 ? { id, title, items } : null;
        } catch {
          return null;
        }
      }),
    );

    return settled.filter(
      (s): s is ProviderRecommendationShelf => s !== null,
    );
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const key = qqPersonalKey(ctx.config);
    if (!key) throw new Error('尚未配置 QQ音乐个性化推荐密钥，请前往音源设置。');

    // The personalized station takes no parameters. Explicit artist/style requests
    // use the Skills search endpoint so the user's selection still matters.
    const keyword = opts.style?.trim() || opts.seedTrack?.artists[0]?.trim() ||
      opts.seedTrack?.title.trim();
    const page = Number(opts.cursor?.match(/^qq_search:(\d{1,5})$/)?.[1] ?? 0);
    const { items, hasMore } = await fetchQQDiscovery(
      keyword ? { keyword, page } : 'radio',
      key, hasQQAuth(ctx.config), fetch, ctx.signal,
    );
    return {
      items: items.filter((item) =>
        !opts.excludeProviderIds?.has(item.providerTrackId) &&
        !(opts.seedTrack?.provider === 'qqmusic' && opts.seedTrack.providerTrackId === item.providerTrackId)
      ).slice(0, opts.limit),
      nextCursor: keyword && hasMore ? `qq_search:${page + 1}` : undefined,
      reason: opts.style ? `风格 · ${keyword}` : keyword ? `循迹 · ${keyword}` : 'QQ音乐 · 猜你喜欢',
    };
  },

  async listUserPlaylists(
    ctx: ProviderRuntimeContext,
  ): Promise<CloudPlaylistSummary[]> {
    if (!hasQQAuth(ctx.config)) return [];
    const cookie = getQQCookie(ctx.config);
    const uin = extractQQUin(cookie, ctx.config.uin);
    if (!uin) return [];

    const url = `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&userid=${encodeURIComponent(uin)}&reqfrom=1&format=json`;
    const res = await fetch(url, {
      headers: {
        ...QQ_HEADERS,
        Cookie: cookie,
      },
      signal: ctx.signal,
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      code?: number;
      data?: {
        mymusic?: Array<{
          id?: string | number;
          title?: string;
          num0?: number;
          laypic?: string;
          picurl?: string;
        }>;
        mydiss?: {
          list?: Array<{
            dissid?: string | number;
            title?: string;
            subtitle?: string;
            picurl?: string;
          }>;
        };
      };
    };
    if (json.code && json.code !== 0) return [];

    const seen = new Set<string>();
    const playlists: CloudPlaylistSummary[] = [];

    for (const m of json.data?.mymusic ?? []) {
      const id = m.id !== undefined ? String(m.id).trim() : '';
      if (!id || id === '0' || seen.has(id)) continue;
      seen.add(id);
      playlists.push({
        id,
        provider: 'qqmusic',
        title: m.title?.trim() || '我喜欢',
        ...(typeof m.num0 === 'number' ? { trackCount: m.num0 } : {}),
        ...(normalizeQQCoverUrl(m.laypic || m.picurl)
          ? { coverUrl: normalizeQQCoverUrl(m.laypic || m.picurl) }
          : {}),
        externalUrl: `https://y.qq.com/n/ryqq/playlist/${id}`,
      });
    }

    for (const d of json.data?.mydiss?.list ?? []) {
      const id = d.dissid !== undefined ? String(d.dissid).trim() : '';
      const title = d.title?.trim();
      if (!id || id === '0' || !title || seen.has(id)) continue;
      seen.add(id);
      const sub = d.subtitle?.replace(/\s+/g, ' ').trim();
      const countMatch = sub?.match(/(\d+)\s*首/);
      playlists.push({
        id,
        provider: 'qqmusic',
        title,
        ...(countMatch ? { trackCount: Number.parseInt(countMatch[1], 10) } : {}),
        ...(normalizeQQCoverUrl(d.picurl)
          ? { coverUrl: normalizeQQCoverUrl(d.picurl) }
          : {}),
        ...(sub ? { subtitle: sub } : {}),
        externalUrl: `https://y.qq.com/n/ryqq/playlist/${id}`,
      });
    }

    return playlists;
  },

  async getUserPlaylistTracks(
    playlistId: string,
    ctx: ProviderRuntimeContext,
    opts?: { page?: number; limit?: number; cursor?: string },
  ): Promise<ProviderCloudPlaylistTracksResult> {
    if (!hasQQAuth(ctx.config)) {
      return { items: [], hasMore: false };
    }
    const cookie = getQQCookie(ctx.config);
    const loggedIn = hasQQAuth(ctx.config);
    const page = Math.max(1, opts?.page ?? 1);
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 100);
    const cacheKey = `${playlistId}:${loggedIn ? 1 : 0}`;

    let cached = qqPlaylistTracksCache.get(cacheKey);
    if (!cached || cached.expiresAt <= Date.now()) {
      const url = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(playlistId)}&format=json`;
      const res = await fetch(url, {
        headers: {
          ...QQ_HEADERS,
          Cookie: cookie,
        },
        signal: ctx.signal,
      });
      if (!res.ok) {
        throw new Error(`QQ Music playlist HTTP ${res.status}`);
      }

      const json = (await res.json()) as {
        code?: number;
        cdlist?: Array<{
          dissname?: string;
          logo?: string;
          songlist?: Array<{
            songmid?: string;
            songname?: string;
            interval?: number;
            albumname?: string;
            albummid?: string;
            singer?: Array<{ name?: string }>;
          }>;
        }>;
      };
      if (json.code && json.code !== 0) {
        throw new Error(`QQ Music playlist code ${json.code}`);
      }

      const cd = json.cdlist?.[0];
      const mapped = (cd?.songlist ?? [])
        .map((s) =>
          mapQQSongInfoToVariant(
            {
              mid: s.songmid,
              name: s.songname,
              interval: s.interval,
              singer: s.singer,
              album: { name: s.albumname, mid: s.albummid },
            },
            loggedIn,
          ),
        )
        .filter((x): x is SourceVariant => x !== null);

      cached = {
        items: mapped,
        title: cd?.dissname?.trim() || undefined,
        coverUrl: normalizeQQCoverUrl(cd?.logo),
        expiresAt: Date.now() + 5 * 60 * 1000,
      };
      qqPlaylistTracksCache.set(cacheKey, cached);
    }

    const offset = (page - 1) * limit;
    const slice = cached.items.slice(offset, offset + limit);
    return {
      items: slice,
      hasMore: offset + limit < cached.items.length,
      totalCount: cached.items.length,
      title: cached.title,
      coverUrl: cached.coverUrl,
    };
  },

  async getLyrics(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    const mid = variant?.providerTrackId;
    if (!mid) return [];

    const cookie = getQQCookie(ctx.config);
    const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1`;
    const res = await fetch(url, {
      headers: {
        ...QQ_HEADERS,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      signal: ctx.signal,
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      code?: number;
      lyric?: string;
      trans?: string;
    };
    if (!json.lyric || !json.lyric.trim()) return [];

    const merged = mergeLyricLayers(json.lyric, json.trans);
    if (merged.lines.length === 0) return [];

    return [
      {
        id: `qqmusic_${mid}`,
        provider: 'qqmusic',
        providerLabel: merged.hasTranslation ? 'QQ音乐 · 双语' : 'QQ音乐',
        sourceTrackId: mid,
        synced: merged.synced,
        offsetMs: merged.offsetMs,
        hasTranslation: merged.hasTranslation,
        hasRomaji: merged.hasRomaji,
        lines: merged.lines,
        rawOriginal: json.lyric,
        rawTranslation: json.trans || undefined,
      },
    ];
  },

  async getMetadata(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<ProviderMetadataResult | null> {
    const mid = variant?.providerTrackId;
    if (!mid) return null;

    const detail = await fetchQQSongDetail(mid, ctx);
    if (!detail) return null;

    const info = detail.info ?? {};
    const company = extractInfoValues(info.company).join(' / ');
    const genres = extractInfoValues(info.genre);
    const language = extractInfoValues(info.lan).join(' / ');
    const pubTime =
      extractInfoValues(info.pub_time)[0] ||
      detail.track_info?.time_public?.trim();
    const intro = extractInfoValues(info.intro).join('\n');

    return {
      releaseDate: pubTime || undefined,
      recordLabel: company || undefined,
      language: language || undefined,
      genres: genres.length > 0 ? genres : undefined,
      intro: intro || undefined,
    };
  },

  async healthCheck(ctx) {
    const res = await fetch(
      'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=test&format=json',
      { headers: QQ_HEADERS, signal: ctx.signal },
    );
    const acc = await this.verifyAccount?.(ctx);
    return {
      ok: res.ok,
      message: acc?.loggedIn
        ? `QQ音乐已登录 (${acc.displayName})`
        : res.ok
          ? 'QQ音乐接口正常 (未登录仅支持搜索/歌词)'
          : `HTTP ${res.status}`,
    };
  },
};
