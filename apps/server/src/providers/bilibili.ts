import QRCode from 'qrcode';
import {
  decodeHtmlEntities,
  detectTrackVersion,
  stripHtmlTags,
  type CloudPlaylistSummary,
  type SourceVariant,
} from '@m3/shared';
import {
  DEFAULT_USER_AGENT,
  type MusicProvider,
  type ProviderCloudPlaylistTracksResult,
  type ProviderRadioFeedResult,
  type ProviderRadioOptions,
  type ProviderRecommendationShelf,
  type ProviderRuntimeContext,
  type ProviderSearchOptions,
  type ProviderSearchPageResult,
} from './base.js';
import { extractCookieValue } from './ytmusic.js';

function toHttpsCoverUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  return raw.startsWith('//') ? `https:${raw}` : raw.replace(/^http:\/\//, 'https://');
}

let cachedBuvid3: string | null = null;

interface CachedBiliStream {
  url: string;
  fallbackUrl?: string;
  mimeType: string;
  expiresAt: number;
}

const biliStreamCache = new Map<string, CachedBiliStream>();

async function getBuvid3(
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<string> {
  if (cachedBuvid3 && !forceRefresh) return cachedBuvid3;
  const res = await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
    headers: { 'User-Agent': DEFAULT_USER_AGENT },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Bilibili SPI HTTP ${res.status}`);
  }
  const json = (await res.json()) as { data?: { b_3?: string } };
  const b3 = json?.data?.b_3;
  if (!b3) throw new Error('Bilibili buvid3 unavailable');
  cachedBuvid3 = b3;
  return b3;
}

function getBiliCookie(config: Record<string, unknown>): string {
  return typeof config.cookie === 'string' ? config.cookie.trim() : '';
}

function hasBiliSession(cookie: string): boolean {
  return /(?:^|;\s*)SESSDATA=[^;\s]+/i.test(cookie);
}

function combineBiliCookie(userCookie: string, buvid3: string): string {
  if (!userCookie) return `buvid3=${buvid3}`;
  if (/(?:^|;\s*)buvid3=/i.test(userCookie)) return userCookie;
  return `${userCookie}; buvid3=${buvid3}`;
}

function parseBiliDurationMs(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(':')
    .map((p) => Number.parseInt(p, 10))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 2) {
    return (parts[0] * 60 + parts[1]) * 1000;
  }
  if (parts.length === 3) {
    return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
  }
  return undefined;
}

interface BiliSearchVideo {
  bvid?: string;
  aid?: number;
  title?: string;
  author?: string;
  pic?: string;
  duration?: string;
  play?: number;
  typename?: string;
}

interface BiliDashAudio {
  id?: number;
  baseUrl?: string;
  base_url?: string;
  backupUrl?: string[];
  backup_url?: string[];
  bandwidth?: number;
  mimeType?: string;
  mime_type?: string;
}

export async function resolveBilibiliAudioStream(
  bvid: string,
  config: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ url: string; fallbackUrl?: string; mimeType: string }> {
  const userCookie = getBiliCookie(config);
  const loggedIn = hasBiliSession(userCookie);
  const cacheKey = `${bvid}:${loggedIn ? 1 : 0}`;
  const cached = biliStreamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      url: cached.url,
      fallbackUrl: cached.fallbackUrl,
      mimeType: cached.mimeType,
    };
  }

  const b3 = await getBuvid3(false, signal);
  const headers = {
    'User-Agent': DEFAULT_USER_AGENT,
    Referer: 'https://www.bilibili.com/',
    Cookie: combineBiliCookie(userCookie, b3),
  };

  const viewRes = await fetch(
    `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
    { headers, signal },
  );
  if (!viewRes.ok) {
    throw new Error(`Bilibili view HTTP ${viewRes.status}`);
  }
  const viewJson = (await viewRes.json()) as {
    code?: number;
    message?: string;
    data?: { cid?: number };
  };
  const cid = viewJson.data?.cid;
  if (!cid) {
    throw new Error(viewJson.message || '未获取到 Bilibili 音频 CID');
  }

  const playRes = await fetch(
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=16&fourk=1`,
    { headers, signal },
  );
  if (!playRes.ok) {
    throw new Error(`Bilibili playurl HTTP ${playRes.status}`);
  }
  const playJson = (await playRes.json()) as {
    code?: number;
    message?: string;
    data?: {
      dash?: { audio?: BiliDashAudio[] };
      durl?: Array<{ url?: string }>;
    };
  };
  if (playJson.code && playJson.code !== 0) {
    throw new Error(playJson.message || `Bilibili code ${playJson.code}`);
  }

  const audios = playJson.data?.dash?.audio ?? [];
  const candidates = audios
    .map((a) => ({
      url: a.baseUrl || a.base_url || '',
      fallbackUrl: (a.backupUrl || a.backup_url)?.[0],
      bandwidth: a.bandwidth ?? 0,
      mimeType: a.mimeType || a.mime_type || 'audio/mp4',
    }))
    .filter((a) => Boolean(a.url));

  candidates.sort((a, b) => b.bandwidth - a.bandwidth);
  const mp4Best =
    candidates.find((c) => c.mimeType.startsWith('audio/mp4')) ?? candidates[0];

  if (!mp4Best) {
    const legacyUrl = playJson.data?.durl?.[0]?.url;
    if (!legacyUrl) {
      throw new Error('Bilibili 未返回可用音频流');
    }
    const result = { url: legacyUrl, mimeType: 'video/mp4' };
    biliStreamCache.set(cacheKey, {
      ...result,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return result;
  }

  const result = {
    url: mp4Best.url,
    fallbackUrl: mp4Best.fallbackUrl,
    mimeType: mp4Best.mimeType,
  };
  biliStreamCache.set(cacheKey, {
    ...result,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return result;
}

export async function createBilibiliQrLogin(
  signal?: AbortSignal,
): Promise<{ url: string; qrcodeKey: string; qrDataUrl: string }> {
  const res = await fetch(
    'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
    {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: 'https://passport.bilibili.com/',
      },
      signal,
    },
  );
  if (!res.ok) {
    throw new Error(`Bilibili QR HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    code?: number;
    message?: string;
    data?: { url?: string; qrcode_key?: string };
  };
  const url = json.data?.url?.trim();
  const qrcodeKey = json.data?.qrcode_key?.trim();
  if (json.code !== 0 || !url || !qrcodeKey) {
    throw new Error(json.message || 'Bilibili 二维码生成失败');
  }

  const qrDataUrl = await QRCode.toDataURL(url, {
    width: 200,
    margin: 2,
    color: { dark: '#000000', light: '#ffffff' },
  });
  return { url, qrcodeKey, qrDataUrl };
}

export async function pollBilibiliQrLogin(
  qrcodeKey: string,
  signal?: AbortSignal,
): Promise<{
  status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
  message?: string;
  cookie?: string;
}> {
  const res = await fetch(
    `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(qrcodeKey)}`,
    {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: 'https://passport.bilibili.com/',
      },
      signal,
    },
  );
  if (!res.ok) {
    throw new Error(`Bilibili poll HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    code?: number;
    message?: string;
    data?: { code?: number; message?: string; url?: string };
  };

  const dCode = json.data?.code;
  if (dCode === 86101) {
    return { status: 'waiting', message: json.data?.message };
  }
  if (dCode === 86090) {
    return { status: 'scanned', message: json.data?.message };
  }
  if (dCode === 86038) {
    return { status: 'expired', message: json.data?.message };
  }
  if (dCode === 0) {
    const cookieMap = new Map<string, string>();
    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [];
    for (const rawCookie of setCookies) {
      const kv = rawCookie.split(';')[0]?.trim();
      if (!kv) continue;
      const eq = kv.indexOf('=');
      if (eq > 0) {
        cookieMap.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
      }
    }
    if (json.data?.url) {
      try {
        const parsedUrl = new URL(json.data.url);
        for (const key of [
          'DedeUserID',
          'DedeUserID__ckMd5',
          'SESSDATA',
          'bili_jct',
        ]) {
          const v = parsedUrl.searchParams.get(key);
          if (v && !cookieMap.has(key)) {
            cookieMap.set(key, v);
          }
        }
      } catch {
        // ignore invalid redirect url
      }
    }
    const cookie = Array.from(cookieMap.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    return { status: 'confirmed', cookie };
  }

  throw new Error(json.data?.message || json.message || `Bilibili code ${dCode}`);
}

export const bilibiliProvider: MusicProvider = {
  manifest: {
    id: 'bilibili',
    name: 'Bilibili 音乐',
    shortName: 'B站',
    category: 'cn',
    capabilities: ['search', 'stream'],
    requiresConfig: false,
    supportsLogin: true,
    defaultEnabled: true,
    accentColor: '#fb7185',
    description:
      '聚合 Bilibili 音乐视频、现场演出、二创翻唱并支持音轨直接播放。',
    configSchema: [
      {
        key: 'cookie',
        label: 'Cookie (SESSDATA)',
        type: 'password',
        placeholder: 'SESSDATA=...; DedeUserID=...',
      },
    ],
  },

  isConfigured() {
    return true;
  },

  getAccountSummary(config) {
    const cookie = getBiliCookie(config);
    if (!hasBiliSession(cookie)) return { loggedIn: false };
    const displayName =
      typeof config.accountName === 'string' && config.accountName.trim()
        ? config.accountName.trim()
        : 'Bilibili';
    const detail =
      typeof config.accountDetail === 'string' && config.accountDetail.trim()
        ? config.accountDetail.trim()
        : undefined;
    return { loggedIn: true, displayName, detail };
  },

  async verifyAccount(ctx: ProviderRuntimeContext) {
    const userCookie = getBiliCookie(ctx.config);
    if (!hasBiliSession(userCookie)) {
      return { loggedIn: false };
    }
    const b3 = await getBuvid3(false, ctx.signal);
    const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: 'https://www.bilibili.com/',
        Cookie: combineBiliCookie(userCookie, b3),
      },
      signal: ctx.signal,
    });
    if (!res.ok) {
      return { loggedIn: false };
    }
    const json = (await res.json()) as {
      code?: number;
      data?: { isLogin?: boolean; uname?: string; vipStatus?: number };
    };
    if (json.code === 0 && json.data?.isLogin) {
      return {
        loggedIn: true,
        displayName: json.data.uname?.trim() || 'Bilibili',
        detail: json.data.vipStatus ? '大会员' : undefined,
      };
    }
    return { loggedIn: false };
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const userCookie = getBiliCookie(ctx.config);
    const page = Math.max(1, opts?.page ?? 1);
    const pageSize = Math.min(limit, 40);

    const attemptSearch = async (buvid3: string, useMusicZone: boolean) => {
      const zoneParam = useMusicZone ? '&tids=3' : '';
      const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(query)}${zoneParam}&page=${page}&page_size=${pageSize}`;
      return fetch(url, {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Referer: 'https://www.bilibili.com/',
          Cookie: combineBiliCookie(userCookie, buvid3),
        },
        signal: ctx.signal,
      });
    };

    const parseItems = (list: BiliSearchVideo[]): SourceVariant[] =>
      list
        .filter((v) => v.bvid && v.title)
        .slice(0, pageSize)
        .map((v): SourceVariant => {
          const cleanTitle = decodeHtmlEntities(stripHtmlTags(v.title!)).trim();
          const cover = v.pic
            ? v.pic.startsWith('//')
              ? `https:${v.pic}`
              : v.pic.replace(/^http:\/\//, 'https://')
            : undefined;

          return {
            provider: 'bilibili',
            providerTrackId: v.bvid!,
            title: cleanTitle,
            artists: v.author ? [v.author.trim()] : ['Bilibili UP主'],
            coverUrl: cover,
            durationMs: parseBiliDurationMs(v.duration),
            playbackKind: 'direct',
            streamUrl: `/api/stream/bilibili/${encodeURIComponent(v.bvid!)}`,
            externalUrl: `https://www.bilibili.com/video/${v.bvid}`,
            qualityLabel: 'B站音频',
            popularity: typeof v.play === 'number' ? v.play : undefined,
            versionTag: detectTrackVersion(cleanTitle),
            extra: {
              bvid: v.bvid,
              playCount: v.play,
            },
          };
        });

    let b3 = await getBuvid3(false, ctx.signal);
    let res = await attemptSearch(b3, true);
    if (res.status === 412) {
      b3 = await getBuvid3(true, ctx.signal);
      res = await attemptSearch(b3, true);
    }

    if (!res.ok) {
      throw new Error(`Bilibili search HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: { result?: BiliSearchVideo[] };
    };
    if (json.code && json.code !== 0) {
      throw new Error(json.message || `Bilibili code ${json.code}`);
    }

    let items = parseItems(json.data?.result ?? []);

    // Fallback to unrestricted search on page 1 if music-zone returns fewer than 5 results
    if (page === 1 && items.length < 5) {
      try {
        const fbRes = await attemptSearch(b3, false);
        if (fbRes.ok) {
          const fbJson = (await fbRes.json()) as {
            code?: number;
            data?: { result?: BiliSearchVideo[] };
          };
          if (!fbJson.code || fbJson.code === 0) {
            const seen = new Set(items.map((x) => x.providerTrackId));
            const extra = parseItems(fbJson.data?.result ?? []).filter(
              (x) => !seen.has(x.providerTrackId),
            );
            items = [...items, ...extra].slice(0, pageSize);
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    return {
      items,
      hasMore: items.length >= pageSize && page < 10,
    };
  },

  async getRecommendations(
    ctx: ProviderRuntimeContext,
    limit = 20,
  ): Promise<ProviderRecommendationShelf[]> {
    const userCookie = getBiliCookie(ctx.config);
    const b3 = await getBuvid3(false, ctx.signal);
    const res = await fetch(
      'https://api.bilibili.com/x/web-interface/ranking/v2?rid=3&type=all',
      {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Referer: 'https://www.bilibili.com/',
          Cookie: combineBiliCookie(userCookie, b3),
        },
        signal: ctx.signal,
      },
    );
    if (!res.ok) return [];

    interface BiliRankItem {
      bvid?: string;
      title?: string;
      pic?: string;
      duration?: number;
      owner?: { name?: string };
      stat?: { view?: number };
    }

    const json = (await res.json()) as {
      code?: number;
      data?: { list?: BiliRankItem[] };
    };
    if (json.code && json.code !== 0) return [];

    const items = (json.data?.list ?? [])
      .filter((v) => v.bvid && v.title && (v.duration ?? 0) >= 30)
      .slice(0, limit)
      .map((v): SourceVariant => {
        const cleanTitle = decodeHtmlEntities(stripHtmlTags(v.title!)).trim();
        const cover = v.pic
          ? v.pic.startsWith('//')
            ? `https:${v.pic}`
            : v.pic.replace(/^http:\/\//, 'https://')
          : undefined;
        return {
          provider: 'bilibili',
          providerTrackId: v.bvid!,
          title: cleanTitle,
          artists: v.owner?.name ? [v.owner.name.trim()] : ['Bilibili UP主'],
          coverUrl: cover,
          durationMs:
            typeof v.duration === 'number' && v.duration > 0
              ? v.duration * 1000
              : undefined,
          playbackKind: 'direct',
          streamUrl: `/api/stream/bilibili/${encodeURIComponent(v.bvid!)}`,
          externalUrl: `https://www.bilibili.com/video/${v.bvid}`,
          qualityLabel: 'B站音频',
          popularity: typeof v.stat?.view === 'number' ? v.stat.view : undefined,
          extra: {
            bvid: v.bvid,
            playCount: v.stat?.view,
          },
        };
      });

    return items.length > 0
      ? [{ id: 'bili_music_rank', title: 'Bilibili 音乐榜', items }]
      : [];
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const userCookie = getBiliCookie(ctx.config);
    const b3 = await getBuvid3(false, ctx.signal);
    const headers = {
      'User-Agent': DEFAULT_USER_AGENT,
      Referer: 'https://www.bilibili.com/',
      Cookie: combineBiliCookie(userCookie, b3),
    };
    const limit = Math.min(Math.max(opts.limit, 1), 30);

    interface BiliFeedItem {
      bvid?: string;
      title?: string;
      pic?: string;
      duration?: number;
      tid?: number;
      tname?: string;
      owner?: { name?: string };
      stat?: { view?: number };
    }

    const MUSIC_TIDS = new Set([3, 28, 29, 30, 31, 59, 130, 193, 243, 244, 265, 266, 267]);

    const mapBiliItem = (v: BiliFeedItem): SourceVariant | null => {
      if (!v.bvid || !v.title) return null;
      const dur = typeof v.duration === 'number' ? v.duration : 0;
      if (dur < 40 || dur > 1200) return null;
      const cleanTitle = decodeHtmlEntities(stripHtmlTags(v.title)).trim();
      if (!cleanTitle) return null;
      return {
        provider: 'bilibili',
        providerTrackId: v.bvid,
        title: cleanTitle,
        artists: v.owner?.name ? [v.owner.name.trim()] : ['Bilibili UP主'],
        coverUrl: toHttpsCoverUrl(v.pic),
        durationMs: dur > 0 ? dur * 1000 : undefined,
        playbackKind: 'direct',
        streamUrl: `/api/stream/bilibili/${encodeURIComponent(v.bvid)}`,
        externalUrl: `https://www.bilibili.com/video/${v.bvid}`,
        qualityLabel: 'B站音频',
        popularity: typeof v.stat?.view === 'number' ? v.stat.view : undefined,
        versionTag: detectTrackVersion(cleanTitle),
        extra: {
          bvid: v.bvid,
          playCount: v.stat?.view,
        },
      };
    };

    const parsedSeq = opts.cursor?.startsWith('bili_radio:')
      ? Number(opts.cursor.split(':')[1] ?? 0)
      : 0;
    const chainedBvid = opts.cursor?.startsWith('bili_rel:')
      ? opts.cursor.slice('bili_rel:'.length).trim()
      : undefined;

    const fetchRelatedByBvid = async (
      bvid: string,
      reason: string,
    ): Promise<ProviderRadioFeedResult | null> => {
      try {
        const relRes = await fetch(
          `https://api.bilibili.com/x/web-interface/archive/related?bvid=${encodeURIComponent(bvid)}`,
          { headers, signal: ctx.signal },
        );
        if (!relRes.ok) return null;
        const relJson = (await relRes.json()) as {
          code?: number;
          data?: BiliFeedItem[];
        };
        const raw = relJson.data ?? [];
        const musicOnly = raw.filter(
          (v) =>
            (v.tid && MUSIC_TIDS.has(v.tid)) ||
            /音乐|翻唱|演奏|MV|现场|Live|单曲|歌|BGM|纯音乐/i.test(
              `${v.tname ?? ''} ${v.title ?? ''}`,
            ),
        );
        const sourceList = musicOnly.length >= 4 ? musicOnly : raw;
        const mapped = sourceList
          .map(mapBiliItem)
          .filter((x): x is SourceVariant => x !== null)
          .filter(
            (x) =>
              x.providerTrackId !== bvid &&
              !opts.excludeProviderIds?.has(x.providerTrackId),
          );
        if (mapped.length === 0) return null;
        const shuffled = mapped.sort(() => Math.random() - 0.5);
        const nextAnchor = shuffled[shuffled.length - 1]?.providerTrackId;
        return {
          items: shuffled.slice(0, limit),
          ...(nextAnchor ? { nextCursor: `bili_rel:${nextAnchor}` } : {}),
          reason,
        };
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        return null;
      }
    };

    // 1) Continue related music chain
    if (chainedBvid) {
      const chained = await fetchRelatedByBvid(
        chainedBvid,
        opts.style ? `风格 · ${opts.style}` : '相似音乐',
      );
      if (chained) return chained;
    }

    // 2) Style-based roaming (search music matching user's style, then expand with related videos)
    if (opts.style && bilibiliProvider.search) {
      const styleQuery = opts.style.trim();
      if (styleQuery) {
        try {
          const page = 1 + (parsedSeq % 4);
          const sr = await bilibiliProvider.search(
            `${styleQuery} 音乐`,
            Math.max(limit, 16),
            ctx,
            { page },
          );
          const list = (Array.isArray(sr) ? sr : sr.items)
            .filter((x) => !opts.excludeProviderIds?.has(x.providerTrackId))
            .sort(() => Math.random() - 0.5);
          if (list.length > 0) {
            const anchor = list[0]!.providerTrackId;
            const rel = await fetchRelatedByBvid(anchor, `风格 · ${styleQuery}`);
            const seen = new Set<string>();
            const merged: SourceVariant[] = [];
            for (const item of [...list.slice(0, 6), ...(rel?.items ?? []), ...list.slice(6)]) {
              if (seen.has(item.providerTrackId)) continue;
              seen.add(item.providerTrackId);
              merged.push(item);
            }
            return {
              items: merged.slice(0, limit),
              nextCursor: rel?.nextCursor ?? `bili_radio:${parsedSeq + 1}`,
              reason: `风格 · ${styleQuery}`,
            };
          }
        } catch (err) {
          if (ctx.signal?.aborted) throw err;
        }
      }
    }

    // 3) Seed-based related music videos
    if (opts.seedTrack) {
      let seedBvid: string | undefined =
        opts.seedTrack.provider === 'bilibili'
          ? opts.seedTrack.providerTrackId
          : undefined;

      if (!seedBvid && bilibiliProvider.search) {
        const q = `${opts.seedTrack.title} ${opts.seedTrack.artists[0] ?? ''}`.trim();
        if (q) {
          try {
            const sr = await bilibiliProvider.search(q, 3, ctx);
            const list = Array.isArray(sr) ? sr : sr.items;
            seedBvid = list[0]?.providerTrackId;
          } catch {
            // fallback below
          }
        }
      }

      if (seedBvid) {
        const rel = await fetchRelatedByBvid(seedBvid, '相似音乐');
        if (rel) return rel;
      }
    }

    // 4) Sub-region fresh music fallback (not hot chart)
    const subRids = [28, 31, 130, 29];
    const rid = Number(opts.channel) || subRids[parsedSeq % subRids.length]!;
    const pn = 1 + ((parsedSeq * 2 + Math.floor(Math.random() * 4)) % 12);
    const newRes = await fetch(
      `https://api.bilibili.com/x/web-interface/newlist?rid=${rid}&ps=20&pn=${pn}`,
      { headers, signal: ctx.signal },
    );
    if (!newRes.ok) return { items: [] };
    const json = (await newRes.json()) as {
      code?: number;
      data?: { archives?: BiliFeedItem[] };
    };
    const pool = (json.data?.archives ?? [])
      .map(mapBiliItem)
      .filter((x): x is SourceVariant => x !== null)
      .filter((x) => !opts.excludeProviderIds?.has(x.providerTrackId))
      .sort(() => Math.random() - 0.5);

    return {
      items: pool.slice(0, limit),
      nextCursor: `bili_radio:${parsedSeq + 1}`,
      reason: '音乐漫游',
    };
  },

  async listUserPlaylists(
    ctx: ProviderRuntimeContext,
  ): Promise<CloudPlaylistSummary[]> {
    const userCookie = getBiliCookie(ctx.config);
    if (!hasBiliSession(userCookie)) return [];

    let mid = extractCookieValue(userCookie, 'DedeUserID') ?? '';
    if (!mid) {
      try {
        const navRes = await fetch('https://api.bilibili.com/x/web-interface/nav', {
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Referer: 'https://www.bilibili.com/',
            Cookie: userCookie,
          },
          signal: ctx.signal,
        });
        const navJson = (await navRes.json()) as {
          data?: { mid?: number };
        };
        if (navJson.data?.mid) {
          mid = String(navJson.data.mid);
        }
      } catch {
        // ignore nav failure
      }
    }
    if (!mid) return [];

    const b3 = await getBuvid3(false, ctx.signal);
    const res = await fetch(
      `https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=${encodeURIComponent(mid)}`,
      {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Referer: 'https://www.bilibili.com/',
          Cookie: combineBiliCookie(userCookie, b3),
        },
        signal: ctx.signal,
      },
    );
    if (!res.ok) return [];

    const json = (await res.json()) as {
      code?: number;
      data?: {
        list?: Array<{
          id?: number;
          title?: string;
          media_count?: number;
        }>;
      };
    };
    if (json.code && json.code !== 0) return [];

    return (json.data?.list ?? [])
      .filter((f) => f.id && f.title)
      .map(
        (f): CloudPlaylistSummary => ({
          id: String(f.id),
          provider: 'bilibili',
          title: f.title!.trim(),
          ...(typeof f.media_count === 'number'
            ? { trackCount: f.media_count }
            : {}),
          externalUrl: `https://space.bilibili.com/${encodeURIComponent(mid)}/favlist?fid=${f.id}`,
        }),
      );
  },

  async getUserPlaylistTracks(
    playlistId: string,
    ctx: ProviderRuntimeContext,
    opts?: { page?: number; limit?: number; cursor?: string },
  ): Promise<ProviderCloudPlaylistTracksResult> {
    const userCookie = getBiliCookie(ctx.config);
    if (!hasBiliSession(userCookie)) {
      return { items: [], hasMore: false };
    }

    const page = Math.max(1, opts?.page ?? 1);
    const ps = Math.min(Math.max(opts?.limit ?? 40, 1), 40);
    const b3 = await getBuvid3(false, ctx.signal);
    const res = await fetch(
      `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${encodeURIComponent(playlistId)}&pn=${page}&ps=${ps}`,
      {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Referer: 'https://www.bilibili.com/',
          Cookie: combineBiliCookie(userCookie, b3),
        },
        signal: ctx.signal,
      },
    );
    if (!res.ok) {
      throw new Error(`Bilibili favorite list HTTP ${res.status}`);
    }

    interface BiliFavMedia {
      bvid?: string;
      title?: string;
      cover?: string;
      duration?: number;
      attr?: number;
      upper?: { name?: string };
      cnt_info?: { play?: number };
    }

    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: {
        info?: { title?: string; cover?: string; media_count?: number };
        medias?: BiliFavMedia[];
        has_more?: boolean;
      };
    };
    if (json.code && json.code !== 0) {
      throw new Error(json.message || `Bilibili code ${json.code}`);
    }

    const items = (json.data?.medias ?? [])
      .filter((m) => m.bvid && m.title && m.attr !== 9 && m.title !== '已失效视频')
      .map((m): SourceVariant => {
        const cleanTitle = decodeHtmlEntities(stripHtmlTags(m.title!)).trim();
        return {
          provider: 'bilibili',
          providerTrackId: m.bvid!,
          title: cleanTitle,
          artists: m.upper?.name ? [m.upper.name.trim()] : ['Bilibili UP主'],
          coverUrl: toHttpsCoverUrl(m.cover),
          durationMs:
            typeof m.duration === 'number' && m.duration > 0
              ? m.duration * 1000
              : undefined,
          playbackKind: 'direct',
          streamUrl: `/api/stream/bilibili/${encodeURIComponent(m.bvid!)}`,
          externalUrl: `https://www.bilibili.com/video/${m.bvid}`,
          qualityLabel: 'B站音频',
          popularity:
            typeof m.cnt_info?.play === 'number' ? m.cnt_info.play : undefined,
          extra: {
            bvid: m.bvid,
            playCount: m.cnt_info?.play,
          },
        };
      });

    return {
      items,
      hasMore: Boolean(json.data?.has_more),
      totalCount: json.data?.info?.media_count,
      title: json.data?.info?.title,
      coverUrl: toHttpsCoverUrl(json.data?.info?.cover),
    };
  },

  async healthCheck(ctx) {
    const b3 = await getBuvid3(true, ctx.signal);
    const acc = await this.verifyAccount?.(ctx);
    return {
      ok: Boolean(b3),
      message: acc?.loggedIn
        ? `Bilibili 已登录 (${acc.displayName})`
        : b3
          ? 'Bilibili 访客指纹与音频流接口正常'
          : '获取 buvid3 失败',
    };
  },
};
