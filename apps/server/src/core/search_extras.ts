import {
  buildCanonicalTrack,
  detectMusicUrl,
  detectTrackVersion,
  normalizeTrackText,
  tracksMatch,
  type CanonicalTrack,
  type ProviderId,
  type ProviderSearchStatus,
  type ResolveLinkResponse,
  type SearchAlbumResult,
  type SearchArtistResult,
  type SearchEntityResponse,
  type SearchEntityTracksResponse,
  type SearchPlaylistResult,
  type SearchSuggestItem,
  type SearchSuggestResponse,
  type SourceVariant,
} from '@m3/shared';
import { DEFAULT_USER_AGENT } from '../providers/base.js';
import { getAppleCredentials, hasAppleAuth } from '../providers/apple.js';
import { localRecordToVariant } from '../providers/local.js';
import { extractQQUin, hasQQAuth } from '../providers/qqmusic.js';
import type { ProviderRegistry } from '../providers/registry.js';
import { buildYtmHeaders } from '../providers/ytmusic.js';
import type { M3Database } from '../storage/db.js';
import { unifiedSearch } from './aggregator.js';

const QQ_HEADERS = {
  Referer: 'https://y.qq.com/',
  'User-Agent': DEFAULT_USER_AGENT,
};

const NETEASE_HEADERS = {
  Referer: 'https://music.163.com/',
  'User-Agent': DEFAULT_USER_AGENT,
};

const BILI_HEADERS = {
  Referer: 'https://www.bilibili.com/',
  'User-Agent': DEFAULT_USER_AGENT,
};

const NETEASE_PLACEHOLDER_ID = '5639395138885805';

function toHttps(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed.replace(/^http:\/\//i, 'https://');
}

function withTimeout(
  parent: AbortSignal | undefined,
  ms: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Request timeout', 'TimeoutError'));
  }, ms);
  const onAbort = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) controller.abort(parent.reason);
    else parent.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onAbort);
    },
  };
}

function resolveAppleSf(query: string, config: Record<string, unknown>): string {
  const sf = typeof config.storefront === 'string' ? config.storefront.trim() : 'auto';
  if (sf && sf !== 'auto') return sf;
  const detailSf =
    typeof config.accountDetail === 'string' && config.accountDetail.length === 2
      ? config.accountDetail
      : undefined;
  if (detailSf) return detailSf;
  return /[\u4e00-\u9fff\u3040-\u30ff]/.test(query) ? 'TW' : 'US';
}

// ============================================================================
// 1. Live Search Suggestions (Suggest)
// ============================================================================

export async function getSearchSuggestions(
  registry: ProviderRegistry,
  db: M3Database,
  query: string,
  opts: { providers?: ProviderId[]; signal?: AbortSignal } = {},
): Promise<SearchSuggestResponse> {
  const trimmed = query.trim();
  if (!trimmed) return { query, items: [] };

  const normQ = normalizeTrackText(trimmed) || trimmed.toLowerCase();
  const provKey =
    opts.providers && opts.providers.length > 0
      ? [...opts.providers].sort().join(',')
      : 'all';
  const cacheKey = `suggest_v1:${normQ}:${provKey}`;
  const cached = db.getCache<SearchSuggestResponse>(cacheKey);
  if (cached) {
    return { query, items: cached.items };
  }

  const onlyLocal =
    opts.providers &&
    opts.providers.length === 1 &&
    opts.providers[0] === 'local';

  // Local hits (synchronous, < 10ms)
  const localItems: SearchSuggestItem[] = db
    .listLocalTracks(trimmed, 3)
    .map((rec) => {
      const variant = localRecordToVariant(rec);
      const track = buildCanonicalTrack([variant]);
      return {
        text: rec.title,
        subtitle: rec.artists.join(' / '),
        kind: 'local',
        provider: 'local',
        coverUrl: track.coverUrl,
        track,
      };
    });

  if (onlyLocal) {
    return { query, items: localItems.slice(0, 8) };
  }

  const qqState = registry.getProvider('qqmusic')
    ? registry.getResolvedState(registry.getProvider('qqmusic')!)
    : null;
  const ytmState = registry.getProvider('ytmusic')
    ? registry.getResolvedState(registry.getProvider('ytmusic')!)
    : null;
  const neteaseState = registry.getProvider('netease')
    ? registry.getResolvedState(registry.getProvider('netease')!)
    : null;

  const fetchQQSuggest = async (): Promise<SearchSuggestItem[]> => {
    if (qqState && !qqState.enabled) return [];
    const { signal, cleanup } = withTimeout(opts.signal, 1500);
    try {
      const cookie =
        typeof qqState?.config.cookie === 'string' ? qqState.config.cookie : '';
      const res = await fetch(
        `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(trimmed)}&format=json`,
        {
          headers: { ...QQ_HEADERS, ...(cookie ? { Cookie: cookie } : {}) },
          signal,
        },
      );
      if (!res.ok) return [];
      const json = (await res.json()) as {
        data?: {
          singer?: { itemlist?: Array<{ name?: string; pic?: string }> };
          song?: { itemlist?: Array<{ name?: string; singer?: string }> };
        };
      };
      const out: SearchSuggestItem[] = [];
      for (const s of (json.data?.singer?.itemlist ?? []).slice(0, 2)) {
        if (!s.name?.trim()) continue;
        out.push({
          text: s.name.trim(),
          subtitle: '歌手',
          kind: 'artist',
          provider: 'qqmusic',
          coverUrl: toHttps(s.pic),
        });
      }
      for (const song of (json.data?.song?.itemlist ?? []).slice(0, 3)) {
        if (!song.name?.trim()) continue;
        out.push({
          text: song.name.trim(),
          subtitle: song.singer?.trim() || '单曲',
          kind: 'track',
          provider: 'qqmusic',
        });
      }
      return out;
    } catch {
      return [];
    } finally {
      cleanup();
    }
  };

  const fetchYtmSuggest = async (): Promise<SearchSuggestItem[]> => {
    if (ytmState && !ytmState.enabled) return [];
    const { signal, cleanup } = withTimeout(opts.signal, 1500);
    try {
      const cookie =
        typeof ytmState?.config.cookie === 'string'
          ? ytmState.config.cookie
          : undefined;
      const res = await fetch(
        'https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false',
        {
          method: 'POST',
          headers: buildYtmHeaders(cookie),
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB_REMIX',
                clientVersion: '1.20250101.01.00',
                hl: 'zh-CN',
                gl: 'US',
              },
            },
            input: trimmed,
          }),
          signal,
        },
      );
      if (!res.ok) return [];
      const json = (await res.json()) as {
        contents?: Array<{
          searchSuggestionsSectionRenderer?: {
            contents?: Array<{
              searchSuggestionRenderer?: {
                suggestion?: { runs?: Array<{ text?: string }> };
              };
            }>;
          };
        }>;
      };
      const runsList =
        json.contents?.[0]?.searchSuggestionsSectionRenderer?.contents ?? [];
      const out: SearchSuggestItem[] = [];
      for (const entry of runsList.slice(0, 4)) {
        const text = (entry.searchSuggestionRenderer?.suggestion?.runs ?? [])
          .map((r) => r.text ?? '')
          .join('')
          .trim();
        if (text) {
          out.push({
            text,
            kind: 'query',
            provider: 'ytmusic',
          });
        }
      }
      return out;
    } catch {
      return [];
    } finally {
      cleanup();
    }
  };

  const fetchNeteaseSuggest = async (): Promise<SearchSuggestItem[]> => {
    if (neteaseState && !neteaseState.enabled) return [];
    const { signal, cleanup } = withTimeout(opts.signal, 1500);
    try {
      const res = await fetch(
        `https://music.163.com/api/search/suggest/web?s=${encodeURIComponent(trimmed)}`,
        { headers: NETEASE_HEADERS, signal },
      );
      if (!res.ok) return [];
      const json = (await res.json()) as {
        result?: {
          artists?: Array<{ name?: string; picUrl?: string }>;
          songs?: Array<{
            name?: string;
            artists?: Array<{ name?: string }>;
          }>;
        };
      };
      const out: SearchSuggestItem[] = [];
      for (const a of (json.result?.artists ?? []).slice(0, 2)) {
        if (!a.name?.trim()) continue;
        const cover =
          a.picUrl && !a.picUrl.includes(NETEASE_PLACEHOLDER_ID)
            ? toHttps(a.picUrl)
            : undefined;
        out.push({
          text: a.name.trim(),
          subtitle: '歌手',
          kind: 'artist',
          provider: 'netease',
          coverUrl: cover,
        });
      }
      for (const s of (json.result?.songs ?? []).slice(0, 3)) {
        if (!s.name?.trim()) continue;
        const artistLine =
          s.artists
            ?.map((x) => x.name?.trim() ?? '')
            .filter(Boolean)
            .join(' / ') || undefined;
        out.push({
          text: s.name.trim(),
          subtitle: artistLine,
          kind: 'track',
          provider: 'netease',
        });
      }
      return out;
    } catch {
      return [];
    } finally {
      cleanup();
    }
  };

  const [qqItems, ytmItems, neItems] = await Promise.all([
    fetchQQSuggest(),
    fetchYtmSuggest(),
    fetchNeteaseSuggest(),
  ]);

  const combined = [...localItems, ...qqItems, ...neItems, ...ytmItems];
  const deduped: SearchSuggestItem[] = [];
  const seen = new Set<string>();

  for (const item of combined) {
    const key =
      item.kind === 'local'
        ? `local:${item.track?.canonicalId ?? item.text}`
        : `${item.kind === 'artist' ? 'artist' : 'text'}:${normalizeTrackText(item.text) || item.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= 8) break;
  }

  const result: SearchSuggestResponse = { query, items: deduped };
  if (deduped.length > 0) {
    db.setCache(cacheKey, result, 2 * 60 * 1000);
  }
  return result;
}

// ============================================================================
// 2. Paste-to-Resolve Music Link
// ============================================================================

async function enrichWithCrossSourcePlayable(
  registry: ProviderRegistry,
  db: M3Database,
  seedVariant: SourceVariant,
  candidateProviders: ProviderId[],
  signal?: AbortSignal,
): Promise<CanonicalTrack> {
  const q = `${seedVariant.title} ${seedVariant.artists[0] ?? ''}`.trim();
  const variants: SourceVariant[] = [seedVariant];
  if (q && candidateProviders.length > 0) {
    try {
      const searchRes = await unifiedSearch(registry, db, q, {
        providers: candidateProviders,
        limitPerProvider: 3,
        timeoutMs: 4000,
        signal,
      });
      for (const t of searchRes.tracks) {
        if (tracksMatch(seedVariant, t)) {
          variants.push(...t.sources);
          break;
        }
      }
    } catch {
      // keep single seed variant
    }
  }
  return buildCanonicalTrack(variants);
}

export async function resolveMusicLink(
  registry: ProviderRegistry,
  db: M3Database,
  rawUrl: string,
  signal?: AbortSignal,
): Promise<ResolveLinkResponse> {
  const parsed = detectMusicUrl(rawUrl);
  if (!parsed) {
    return {
      ok: false,
      kind: 'track',
      provider: 'ytmusic',
      title: rawUrl,
      tracks: [],
      sourceUrl: rawUrl,
      error: '暂不支持解析该链接格式',
    };
  }

  try {
    if (parsed.provider === 'ytmusic') {
      const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(parsed.id)}`;
      let title = `YouTube Video (${parsed.id})`;
      let author = 'YouTube';
      let coverUrl = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;

      try {
        const res = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
          { signal },
        );
        if (res.ok) {
          const json = (await res.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
          if (json.title?.trim()) title = json.title.trim();
          if (json.author_name?.trim()) {
            author = json.author_name.replace(/\s*-\s*Topic$/i, '').trim();
          }
          if (json.thumbnail_url?.trim()) coverUrl = json.thumbnail_url.trim();
        }
      } catch {
        // fallback defaults
      }

      // Split "Artist - Title" if uploader is generic channel
      let artists = [author];
      const dashIdx = title.indexOf(' - ');
      if (dashIdx > 0 && dashIdx < 40) {
        const left = title.slice(0, dashIdx).trim();
        const right = title.slice(dashIdx + 3).trim();
        if (left && right) {
          artists = [left];
          title = right;
        }
      }

      const variant: SourceVariant = {
        provider: 'ytmusic',
        providerTrackId: parsed.id,
        title,
        artists,
        coverUrl,
        playbackKind: 'youtube',
        videoId: parsed.id,
        streamUrl: `/api/stream/ytmusic/${encodeURIComponent(parsed.id)}`,
        externalUrl: `https://music.youtube.com/watch?v=${parsed.id}`,
        qualityLabel: '完整音轨',
        versionTag: detectTrackVersion(title),
      };
      const track = buildCanonicalTrack([variant]);
      return {
        ok: true,
        kind: 'track',
        provider: 'ytmusic',
        title: track.title,
        tracks: [track],
        sourceUrl: parsed.rawUrl,
      };
    }

    if (parsed.provider === 'bilibili') {
      const res = await fetch(
        `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(parsed.id)}`,
        { headers: BILI_HEADERS, signal },
      );
      if (!res.ok) {
        throw new Error(`Bilibili HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        code?: number;
        message?: string;
        data?: {
          bvid?: string;
          title?: string;
          pic?: string;
          duration?: number;
          owner?: { name?: string };
        };
      };
      if (json.code && json.code !== 0) {
        throw new Error(json.message || `Bilibili error ${json.code}`);
      }
      const d = json.data;
      const title = d?.title?.trim() || parsed.id;
      const variant: SourceVariant = {
        provider: 'bilibili',
        providerTrackId: d?.bvid || parsed.id,
        title,
        artists: d?.owner?.name?.trim() ? [d.owner.name.trim()] : ['Bilibili UP主'],
        coverUrl: toHttps(d?.pic),
        durationMs:
          typeof d?.duration === 'number' && d.duration > 0
            ? d.duration * 1000
            : undefined,
        playbackKind: 'direct',
        streamUrl: `/api/stream/bilibili/${encodeURIComponent(parsed.id)}`,
        externalUrl: `https://www.bilibili.com/video/${parsed.id}`,
        qualityLabel: 'B站音频',
        versionTag: detectTrackVersion(title),
      };
      const track = buildCanonicalTrack([variant]);
      return {
        ok: true,
        kind: 'track',
        provider: 'bilibili',
        title: track.title,
        tracks: [track],
        sourceUrl: parsed.rawUrl,
      };
    }

    if (parsed.provider === 'qqmusic') {
      const qqProv = registry.getProvider('qqmusic');
      const qqCfg = qqProv ? registry.getResolvedState(qqProv).config : {};
      const loggedIn = hasQQAuth(qqCfg);
      const cookie = typeof qqCfg.cookie === 'string' ? qqCfg.cookie.trim() : '';

      if (parsed.kind === 'track') {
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
              param: { song_mid: parsed.id },
            },
          }),
          signal,
        });
        if (!res.ok) throw new Error(`QQ Music HTTP ${res.status}`);
        const json = (await res.json()) as {
          songinfo?: {
            data?: {
              track_info?: {
                mid?: string;
                name?: string;
                interval?: number;
                time_public?: string;
                singer?: Array<{ name?: string }>;
                album?: { name?: string; mid?: string };
              };
            };
          };
        };
        const ti = json.songinfo?.data?.track_info;
        if (!ti?.name) {
          throw new Error('未找到该 QQ 音乐单曲');
        }
        const artists =
          ti.singer?.map((s) => s.name?.trim() ?? '').filter(Boolean) ?? [];
        const albumMid = ti.album?.mid?.trim();
        const variant: SourceVariant = {
          provider: 'qqmusic',
          providerTrackId: ti.mid || parsed.id,
          title: ti.name,
          artists: artists.length > 0 ? artists : ['未知艺人'],
          album: ti.album?.name?.trim() || undefined,
          coverUrl: albumMid
            ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
            : undefined,
          durationMs:
            typeof ti.interval === 'number' && ti.interval > 0
              ? ti.interval * 1000
              : undefined,
          playbackKind: loggedIn ? 'direct' : 'external',
          streamUrl: `/api/stream/qqmusic/${encodeURIComponent(ti.mid || parsed.id)}`,
          externalUrl: `https://y.qq.com/n/ryqq/songDetail/${ti.mid || parsed.id}`,
          qualityLabel: loggedIn ? 'QQ 音频' : undefined,
          releaseDate: ti.time_public?.trim() || undefined,
          versionTag: detectTrackVersion(ti.name, ti.album?.name),
        };
        const track = loggedIn
          ? buildCanonicalTrack([variant])
          : await enrichWithCrossSourcePlayable(
              registry,
              db,
              variant,
              ['ytmusic', 'bilibili'],
              signal,
            );
        return {
          ok: true,
          kind: 'track',
          provider: 'qqmusic',
          title: track.title,
          tracks: [track],
          sourceUrl: parsed.rawUrl,
        };
      }

      const entityRes = await getSearchEntityTracks(
        registry,
        db,
        'qqmusic',
        parsed.kind,
        parsed.id,
        undefined,
        signal,
      );
      return {
        ok: true,
        kind: parsed.kind,
        provider: 'qqmusic',
        title: entityRes.title,
        tracks: entityRes.tracks,
        sourceUrl: parsed.rawUrl,
      };
    }

    if (parsed.provider === 'netease') {
      if (parsed.kind === 'track') {
        const res = await fetch(
          `https://music.163.com/api/song/detail/?ids=[${encodeURIComponent(parsed.id)}]`,
          { headers: NETEASE_HEADERS, signal },
        );
        if (!res.ok) throw new Error(`NetEase HTTP ${res.status}`);
        const json = (await res.json()) as {
          songs?: Array<{
            id?: number;
            name?: string;
            duration?: number;
            artists?: Array<{ name?: string }>;
            album?: { name?: string; picUrl?: string };
          }>;
        };
        const s = json.songs?.[0];
        if (!s?.name) throw new Error('未找到该网易云音乐单曲');
        const artists =
          s.artists?.map((a) => a.name?.trim() ?? '').filter(Boolean) ?? [];
        const pic = s.album?.picUrl;
        const cleanPic =
          pic && !pic.includes(NETEASE_PLACEHOLDER_ID) ? toHttps(pic) : undefined;
        const variant: SourceVariant = {
          provider: 'netease',
          providerTrackId: String(s.id ?? parsed.id),
          title: s.name,
          artists: artists.length > 0 ? artists : ['未知艺人'],
          album: s.album?.name?.trim() || undefined,
          coverUrl: cleanPic,
          durationMs: s.duration || undefined,
          playbackKind: 'external',
          externalUrl: `https://music.163.com/#/song?id=${parsed.id}`,
          versionTag: detectTrackVersion(s.name, s.album?.name),
        };
        const track = await enrichWithCrossSourcePlayable(
          registry,
          db,
          variant,
          ['ytmusic', 'qqmusic', 'bilibili'],
          signal,
        );
        return {
          ok: true,
          kind: 'track',
          provider: 'netease',
          title: track.title,
          tracks: [track],
          sourceUrl: parsed.rawUrl,
        };
      }

      const entityRes = await getSearchEntityTracks(
        registry,
        db,
        'netease',
        parsed.kind,
        parsed.id,
        undefined,
        signal,
      );
      return {
        ok: true,
        kind: parsed.kind,
        provider: 'netease',
        title: entityRes.title,
        tracks: entityRes.tracks,
        sourceUrl: parsed.rawUrl,
      };
    }

    if (parsed.provider === 'apple') {
      const appleProv = registry.getProvider('apple');
      const appleCfg = appleProv ? registry.getResolvedState(appleProv).config : {};
      const loggedIn = hasAppleAuth(appleCfg);
      const sf = parsed.storefront || 'us';
      const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(parsed.id)}&country=${encodeURIComponent(sf)}&entity=song&limit=50`;
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`Apple Music HTTP ${res.status}`);
      const json = (await res.json()) as {
        results?: Array<{
          wrapperType?: string;
          collectionName?: string;
          trackId?: number;
          trackName?: string;
          artistName?: string;
          artworkUrl100?: string;
          previewUrl?: string;
          trackTimeMillis?: number;
          trackViewUrl?: string;
          releaseDate?: string;
          primaryGenreName?: string;
        }>;
      };
      const items = json.results ?? [];
      const songs = items.filter((r) => r.wrapperType === 'track' && r.trackName);
      if (songs.length === 0) {
        throw new Error('未在 Apple Music 找到对应曲目');
      }

      const canonicals: CanonicalTrack[] = songs.map((s) => {
        const artists = s.artistName
          ? s.artistName
              .split(/[,&]/)
              .map((a) => a.trim())
              .filter(Boolean)
          : ['Apple Music'];
        const variant: SourceVariant = {
          provider: 'apple',
          providerTrackId: String(s.trackId),
          title: s.trackName!,
          artists: artists.length > 0 ? artists : ['Apple Music'],
          album: s.collectionName || undefined,
          coverUrl: s.artworkUrl100
            ? s.artworkUrl100.replace('100x100bb', '600x600bb')
            : undefined,
          durationMs: s.trackTimeMillis || undefined,
          playbackKind: loggedIn
            ? 'musickit'
            : s.previewUrl
              ? 'preview'
              : 'external',
          previewUrl: s.previewUrl || undefined,
          externalUrl: s.trackViewUrl || parsed.rawUrl,
          qualityLabel: loggedIn
            ? 'Apple Music'
            : s.previewUrl
              ? '30s AAC 试听'
              : 'Apple Music 直达',
          releaseDate: s.releaseDate ? s.releaseDate.slice(0, 10) : undefined,
          genres: s.primaryGenreName ? [s.primaryGenreName] : undefined,
          versionTag: detectTrackVersion(s.trackName!, s.collectionName),
        };
        return buildCanonicalTrack([variant]);
      });

      const collectionTitle =
        items.find((r) => r.collectionName)?.collectionName ||
        canonicals[0]?.title ||
        parsed.id;
      return {
        ok: true,
        kind: parsed.kind,
        provider: 'apple',
        title: parsed.kind === 'track' ? canonicals[0].title : collectionTitle,
        tracks: parsed.kind === 'track' ? [canonicals[0]] : canonicals,
        sourceUrl: parsed.rawUrl,
      };
    }

    return {
      ok: false,
      kind: parsed.kind,
      provider: parsed.provider,
      title: parsed.rawUrl,
      tracks: [],
      sourceUrl: parsed.rawUrl,
      error: '该平台链接解析尚未接入',
    };
  } catch (err) {
    return {
      ok: false,
      kind: parsed.kind,
      provider: parsed.provider,
      title: parsed.rawUrl,
      tracks: [],
      sourceUrl: parsed.rawUrl,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ============================================================================
// 3. Multi-Dimension Entity Search (Artists / Albums / Playlists) & Expansion
// ============================================================================

const YTM_ENTITY_CLIENT = {
  clientName: 'WEB_REMIX',
  clientVersion: '1.20250115.01.00',
  hl: 'zh-CN',
  gl: 'US',
};

const YTM_ENTITY_SEARCH_PARAMS: Record<'artist' | 'album' | 'playlist', string> = {
  artist: 'EgWKAQIgAWoKEAkQBRAKEAMQBA%3D%3D',
  album: 'EgWKAQIYAWoKEAkQBRAKEAMQBA%3D%3D',
  playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
};

const YTM_PLAY_COUNT_RE = /播放次数|次观看|views?|plays?|monthly listeners?|位订阅者|subscribers?/i;
const YTM_DURATION_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;

export function upgradeYtmThumb(raw?: string): string | undefined {
  const url = toHttps(raw);
  if (!url) return undefined;
  return url
    .replace(/=w\d+-h\d+[^=&]*/i, '=w400-h400-p-l90-rj')
    .replace(/=s\d+[^=&]*/i, '=s400');
}

function parseDurationText(text?: string): number | undefined {
  const trimmed = text?.trim();
  if (!trimmed || !YTM_DURATION_RE.test(trimmed)) return undefined;
  const parts = trimmed.split(':').map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  let sec = 0;
  for (const part of parts) {
    sec = sec * 60 + part;
  }
  return sec > 0 ? sec * 1000 : undefined;
}

interface YtmTextRun {
  text?: string;
  navigationEndpoint?: { browseEndpoint?: YtmBrowseEndpoint };
}

interface YtmBrowseEndpoint {
  browseId?: string;
  browseEndpointContextSupportedConfigs?: {
    browseEndpointContextMusicConfig?: { pageType?: string };
  };
}

interface YtmThumbnailEntry {
  url?: string;
}

interface YtmListItemRenderer {
  navigationEndpoint?: { browseEndpoint?: YtmBrowseEndpoint };
  playlistItemData?: { videoId?: string };
  overlay?: {
    musicItemThumbnailOverlayRenderer?: {
      content?: {
        musicPlayButtonRenderer?: {
          playNavigationEndpoint?: { watchEndpoint?: { videoId?: string } };
        };
      };
    };
  };
  flexColumns?: Array<{
    musicResponsiveListItemFlexColumnRenderer?: {
      text?: { runs?: YtmTextRun[] };
    };
  }>;
  fixedColumns?: Array<{
    musicResponsiveListItemFixedColumnRenderer?: {
      text?: { runs?: YtmTextRun[] };
    };
  }>;
  thumbnail?: {
    musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtmThumbnailEntry[] } };
  };
}

function joinRuns(runs?: YtmTextRun[]): string {
  return (runs ?? []).map((r) => r.text ?? '').join('').trim();
}

function pickLastThumb(thumbnails?: YtmThumbnailEntry[]): string | undefined {
  if (!thumbnails || thumbnails.length === 0) return undefined;
  return upgradeYtmThumb(thumbnails[thumbnails.length - 1]?.url);
}

/**
 * Parse YouTube Music search results into typed artist/album/playlist entities.
 */
export function parseYtmEntitySearchResponse(
  data: unknown,
  type: 'artist' | 'album' | 'playlist',
): {
  artists: SearchArtistResult[];
  albums: SearchAlbumResult[];
  playlists: SearchPlaylistResult[];
} {
  const artists: SearchArtistResult[] = [];
  const albums: SearchAlbumResult[] = [];
  const playlists: SearchPlaylistResult[] = [];
  const seenIds = new Set<string>();

  const root = data as {
    contents?: {
      tabbedSearchResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{
                  musicShelfRenderer?: {
                    contents?: Array<{
                      musicResponsiveListItemRenderer?: YtmListItemRenderer;
                    }>;
                  };
                }>;
              };
            };
          };
        }>;
      };
    };
  };

  const sections =
    root?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents ?? [];

  const expectedPageHint =
    type === 'artist' ? 'ARTIST' : type === 'album' ? 'ALBUM' : 'PLAYLIST';

  for (const section of sections) {
    const contents = section.musicShelfRenderer?.contents ?? [];
    for (const entry of contents) {
      const r = entry.musicResponsiveListItemRenderer;
      if (!r) continue;
      const firstRunNav =
        r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text
          ?.runs?.[0]?.navigationEndpoint?.browseEndpoint;
      const nav = r.navigationEndpoint?.browseEndpoint ?? firstRunNav;
      const browseId = nav?.browseId?.trim();
      if (!browseId || seenIds.has(browseId)) continue;

      const pageType =
        nav?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
      if (pageType && !pageType.toUpperCase().includes(expectedPageHint)) {
        continue;
      }

      const cols = (r.flexColumns ?? []).map((fc) =>
        joinRuns(fc.musicResponsiveListItemFlexColumnRenderer?.text?.runs),
      );
      const primaryTitle = cols[0]?.trim();
      if (!primaryTitle) continue;

      seenIds.add(browseId);
      const subtitleRaw = cols[1]?.trim() ?? '';
      const coverUrl = pickLastThumb(
        r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails,
      );

      if (type === 'artist') {
        artists.push({
          id: browseId,
          name: primaryTitle,
          provider: 'ytmusic',
          coverUrl,
          subtitle: subtitleRaw || 'YouTube Music',
          externalUrl: `https://music.youtube.com/channel/${browseId}`,
        });
      } else if (type === 'album') {
        const parts = subtitleRaw
          .split(/\s*[•·]\s*/)
          .map((p) => p.trim())
          .filter(Boolean);
        let releaseDate: string | undefined;
        const parsedArtists: string[] = [];
        for (const p of parts) {
          const yearMatch = p.match(/^(\d{4})年?$/);
          if (yearMatch) {
            releaseDate = yearMatch[1];
            continue;
          }
          if (/^(专辑|Album|EP|单曲|Single)$/i.test(p)) continue;
          parsedArtists.push(p);
        }
        albums.push({
          id: browseId,
          title: primaryTitle,
          artists: parsedArtists.length > 0 ? parsedArtists : ['YouTube Music'],
          provider: 'ytmusic',
          coverUrl,
          releaseDate,
          externalUrl: `https://music.youtube.com/browse/${browseId}`,
        });
      } else {
        const creator = subtitleRaw.split(/\s*[•·]\s*/)[0]?.trim() || undefined;
        const playlistUrl = browseId.startsWith('VL')
          ? `https://music.youtube.com/playlist?list=${browseId.slice(2)}`
          : `https://music.youtube.com/browse/${browseId}`;
        playlists.push({
          id: browseId,
          title: primaryTitle,
          creator,
          provider: 'ytmusic',
          coverUrl,
          externalUrl: playlistUrl,
        });
      }

      if (seenIds.size >= 15) break;
    }
    if (seenIds.size >= 15) break;
  }

  return { artists, albums, playlists };
}

function parseYtmBrowseResponse(
  data: unknown,
  type: 'artist' | 'album' | 'playlist',
  id: string,
  titleHint?: string,
): {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  tracks: CanonicalTrack[];
} {
  interface YtmHeaderNode {
    title?: { runs?: YtmTextRun[] };
    subtitle?: { runs?: YtmTextRun[] };
    straplineTextOne?: { runs?: YtmTextRun[] };
    thumbnail?: {
      musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtmThumbnailEntry[] } };
    };
  }

  const root = data as {
    header?: {
      musicImmersiveHeaderRenderer?: YtmHeaderNode;
      musicDetailHeaderRenderer?: YtmHeaderNode;
    };
    contents?: {
      twoColumnBrowseResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{ musicResponsiveHeaderRenderer?: YtmHeaderNode }>;
              };
            };
          };
        }>;
      };
    };
  };

  const hdr =
    root?.header?.musicImmersiveHeaderRenderer ||
    root?.header?.musicDetailHeaderRenderer ||
    root?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer;

  const title = joinRuns(hdr?.title?.runs) || titleHint || id;
  const strapline = joinRuns(hdr?.straplineTextOne?.runs);
  const hdrSub = joinRuns(hdr?.subtitle?.runs);
  const coverUrl = pickLastThumb(
    hdr?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails,
  );
  const subtitle =
    strapline || hdrSub || (type === 'artist' ? '热门单曲' : undefined);

  const items: YtmListItemRenderer[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object' || items.length >= 60) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (
      rec.musicResponsiveListItemRenderer &&
      typeof rec.musicResponsiveListItemRenderer === 'object'
    ) {
      items.push(rec.musicResponsiveListItemRenderer as YtmListItemRenderer);
    }
    for (const v of Object.values(rec)) {
      walk(v);
    }
  };
  walk(data);

  const fallbackArtist = strapline || (type === 'artist' ? title : 'YouTube Music');
  const seenVids = new Set<string>();
  const tracks: CanonicalTrack[] = [];

  for (const r of items) {
    const vid =
      r.playlistItemData?.videoId?.trim() ||
      r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint?.watchEndpoint?.videoId?.trim();
    if (!vid || seenVids.has(vid)) continue;
    seenVids.add(vid);

    const cols = (r.flexColumns ?? []).map((fc) =>
      joinRuns(fc.musicResponsiveListItemFlexColumnRenderer?.text?.runs),
    );
    const fixed = (r.fixedColumns ?? []).map((fc) =>
      joinRuns(fc.musicResponsiveListItemFixedColumnRenderer?.text?.runs),
    );

    const trackTitle = cols[0]?.trim();
    if (!trackTitle) continue;

    const rawArtistCol = cols[1]?.trim() ?? '';
    const artistCandidate =
      rawArtistCol &&
      !YTM_PLAY_COUNT_RE.test(rawArtistCol) &&
      !YTM_DURATION_RE.test(rawArtistCol)
        ? rawArtistCol
            .split(/\s*[•&,、/]\s*/)
            .map((a) => a.trim())
            .filter(Boolean)
        : [];
    const artists =
      artistCandidate.length > 0 ? artistCandidate : [fallbackArtist];

    let durationMs: number | undefined;
    for (const text of [...fixed, ...cols.slice(1)]) {
      const parsed = parseDurationText(text);
      if (parsed !== undefined) {
        durationMs = parsed;
        break;
      }
    }

    let trackAlbum = type === 'album' ? title : undefined;
    if (!trackAlbum) {
      for (const candidate of [cols[3], cols[2]]) {
        const clean = candidate?.trim();
        if (
          clean &&
          !YTM_PLAY_COUNT_RE.test(clean) &&
          !YTM_DURATION_RE.test(clean)
        ) {
          trackAlbum = clean;
          break;
        }
      }
    }

    const trackCover =
      pickLastThumb(r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
      coverUrl;

    tracks.push(
      buildCanonicalTrack([
        {
          provider: 'ytmusic',
          providerTrackId: vid,
          videoId: vid,
          title: trackTitle,
          artists,
          album: trackAlbum,
          coverUrl: trackCover,
          durationMs,
          playbackKind: 'youtube',
          streamUrl: `/api/stream/ytmusic/${encodeURIComponent(vid)}`,
          externalUrl: `https://music.youtube.com/watch?v=${encodeURIComponent(vid)}`,
          qualityLabel: 'YouTube 音频',
          versionTag: detectTrackVersion(trackTitle, trackAlbum),
        },
      ]),
    );
  }

  return { title, subtitle, coverUrl, tracks };
}

function scoreEntityMatch(
  label: string,
  normQuery: string,
  queryTokens: string[],
  rank: number,
  hasCover: boolean,
): number {
  const normLabel = normalizeTrackText(label) || label.trim().toLowerCase();
  let score = 40 / (rank + 1) + (hasCover ? 5 : 0);
  if (normQuery) {
    if (normLabel === normQuery) {
      score += 100;
    } else if (normLabel.startsWith(normQuery)) {
      score += 60;
    } else if (normLabel.includes(normQuery)) {
      score += 35;
    } else if (queryTokens.length > 0) {
      let hits = 0;
      for (const tok of queryTokens) {
        if (normLabel.includes(tok)) hits += 1;
      }
      score += hits * 15;
    }
  }
  return score;
}

export async function searchEntities(
  registry: ProviderRegistry,
  db: M3Database,
  query: string,
  type: 'artist' | 'album' | 'playlist',
  opts: { providers?: ProviderId[]; refresh?: boolean; signal?: AbortSignal } = {},
): Promise<SearchEntityResponse> {
  const startedAt = Date.now();
  const trimmed = query.trim();
  const normQ = normalizeTrackText(trimmed) || trimmed.toLowerCase();
  const queryTokens = normQ.split(/\s+/).filter(Boolean);
  const filterSet =
    opts.providers && opts.providers.length > 0
      ? new Set(opts.providers)
      : null;
  const provKey = filterSet ? Array.from(filterSet).sort().join(',') : 'all';
  const cacheKey = `search_entity_v2:${type}:${normQ}:${provKey}`;

  if (!opts.refresh) {
    const cached = db.getCache<SearchEntityResponse>(cacheKey);
    if (cached) return cached;
  }

  const providerStatus: Record<string, ProviderSearchStatus> = {};
  const scoredArtists: Array<{ item: SearchArtistResult; score: number }> = [];
  const scoredAlbums: Array<{ item: SearchAlbumResult; score: number }> = [];
  const scoredPlaylists: Array<{ item: SearchPlaylistResult; score: number }> = [];

  const pushArtist = (item: SearchArtistResult, rank: number) => {
    scoredArtists.push({
      item,
      score: scoreEntityMatch(
        item.name,
        normQ,
        queryTokens,
        rank,
        Boolean(item.coverUrl),
      ),
    });
  };
  const pushAlbum = (item: SearchAlbumResult, rank: number) => {
    scoredAlbums.push({
      item,
      score: scoreEntityMatch(
        `${item.title} ${item.artists.join(' ')}`,
        normQ,
        queryTokens,
        rank,
        Boolean(item.coverUrl),
      ),
    });
  };
  const pushPlaylist = (item: SearchPlaylistResult, rank: number) => {
    scoredPlaylists.push({
      item,
      score: scoreEntityMatch(
        `${item.title} ${item.creator ?? ''}`,
        normQ,
        queryTokens,
        rank,
        Boolean(item.coverUrl),
      ),
    });
  };

  const isSelectedAndEnabled = (id: ProviderId, useFilter: boolean): boolean => {
    const prov = registry.getProvider(id);
    if (!prov) return false;
    if (useFilter && filterSet && !filterSet.has(id)) return false;
    const state = registry.getResolvedState(prov);
    return state.enabled && state.configured;
  };

  const buildProviderTasks = (useFilter: boolean): Promise<void>[] => {
    const tasks: Promise<void>[] = [];

    // Local albums & artists
    if (
      isSelectedAndEnabled('local', useFilter) &&
      (type === 'album' || type === 'artist')
    ) {
      tasks.push(
        (async () => {
          const t0 = Date.now();
          const records = db.listLocalTracks(trimmed, 80);
          let count = 0;
          if (type === 'album') {
            const seenAlbum = new Set<string>();
            for (const rec of records) {
              const albumName = rec.album?.trim();
              if (!albumName || seenAlbum.has(albumName.toLowerCase())) continue;
              seenAlbum.add(albumName.toLowerCase());
              pushAlbum(
                {
                  id: albumName,
                  title: albumName,
                  artists: rec.artists,
                  provider: 'local',
                  coverUrl: rec.hasCover
                    ? `/api/local/cover/${rec.id}`
                    : undefined,
                },
                count,
              );
              count += 1;
            }
          } else {
            const seenArtist = new Set<string>();
            for (const rec of records) {
              for (const art of rec.artists) {
                const key = art.trim().toLowerCase();
                if (!key || seenArtist.has(key)) continue;
                seenArtist.add(key);
                pushArtist(
                  {
                    id: art.trim(),
                    name: art.trim(),
                    provider: 'local',
                    coverUrl: rec.hasCover
                      ? `/api/local/cover/${rec.id}`
                      : undefined,
                    subtitle: '本地曲库',
                  },
                  count,
                );
                count += 1;
              }
            }
          }
          providerStatus.local = {
            ok: true,
            count,
            ms: Math.max(1, Date.now() - t0),
          };
        })(),
      );
    }

    // YouTube Music Entities
    if (isSelectedAndEnabled('ytmusic', useFilter)) {
      tasks.push(
        (async () => {
          const t0 = Date.now();
          const { signal, cleanup } = withTimeout(opts.signal, 6000);
          try {
            const prov = registry.getProvider('ytmusic')!;
            const state = registry.getResolvedState(prov);
            const cookie =
              typeof state.config.cookie === 'string'
                ? state.config.cookie.trim()
                : '';
            const res = await fetch(
              'https://music.youtube.com/youtubei/v1/search?prettyPrint=false',
              {
                method: 'POST',
                headers: buildYtmHeaders(cookie),
                body: JSON.stringify({
                  context: { client: YTM_ENTITY_CLIENT },
                  query: trimmed,
                  params: YTM_ENTITY_SEARCH_PARAMS[type],
                }),
                signal,
              },
            );
            if (!res.ok) throw new Error(`YTMusic HTTP ${res.status}`);
            const parsed = parseYtmEntitySearchResponse(await res.json(), type);
            parsed.artists.forEach((item, idx) => pushArtist(item, idx));
            parsed.albums.forEach((item, idx) => pushAlbum(item, idx));
            parsed.playlists.forEach((item, idx) => pushPlaylist(item, idx));
            const count =
              type === 'artist'
                ? parsed.artists.length
                : type === 'album'
                  ? parsed.albums.length
                  : parsed.playlists.length;
            providerStatus.ytmusic = { ok: true, count, ms: Date.now() - t0 };
          } catch (err) {
            providerStatus.ytmusic = {
              ok: false,
              count: 0,
              ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            };
          } finally {
            cleanup();
          }
        })(),
      );
    }

    // NetEase Entities
    if (isSelectedAndEnabled('netease', useFilter)) {
      tasks.push(
        (async () => {
          const t0 = Date.now();
          const { signal, cleanup } = withTimeout(opts.signal, 6000);
          try {
            const typeCode =
              type === 'artist' ? 100 : type === 'album' ? 10 : 1000;
            const res = await fetch(
              `https://music.163.com/api/search/get/web?s=${encodeURIComponent(trimmed)}&type=${typeCode}&limit=15&offset=0`,
              { headers: NETEASE_HEADERS, signal },
            );
            if (!res.ok) throw new Error(`NetEase HTTP ${res.status}`);
            const json = (await res.json()) as {
              result?: {
                artists?: Array<{
                  id?: number;
                  name?: string;
                  picUrl?: string;
                  img1v1Url?: string;
                  albumSize?: number;
                }>;
                albums?: Array<{
                  id?: number;
                  name?: string;
                  picUrl?: string;
                  size?: number;
                  publishTime?: number;
                  artist?: { name?: string };
                  artists?: Array<{ name?: string }>;
                }>;
                playlists?: Array<{
                  id?: number;
                  name?: string;
                  coverImgUrl?: string;
                  trackCount?: number;
                  creator?: { nickname?: string };
                }>;
              };
            };
            let count = 0;
            if (type === 'artist') {
              for (const a of json.result?.artists ?? []) {
                if (!a.id || !a.name) continue;
                const pic = a.picUrl || a.img1v1Url;
                pushArtist(
                  {
                    id: String(a.id),
                    name: a.name,
                    provider: 'netease',
                    coverUrl:
                      pic && !pic.includes(NETEASE_PLACEHOLDER_ID)
                        ? toHttps(pic)
                        : undefined,
                    subtitle: a.albumSize ? `${a.albumSize} 张专辑` : undefined,
                    externalUrl: `https://music.163.com/#/artist?id=${a.id}`,
                  },
                  count,
                );
                count += 1;
              }
            } else if (type === 'album') {
              for (const al of json.result?.albums ?? []) {
                if (!al.id || !al.name) continue;
                const arts =
                  al.artists?.map((x) => x.name?.trim() ?? '').filter(Boolean) ??
                  (al.artist?.name ? [al.artist.name] : []);
                pushAlbum(
                  {
                    id: String(al.id),
                    title: al.name,
                    artists: arts.length > 0 ? arts : ['网易云音乐'],
                    provider: 'netease',
                    coverUrl: toHttps(al.picUrl),
                    trackCount: al.size,
                    releaseDate: al.publishTime
                      ? new Date(al.publishTime).toISOString().slice(0, 10)
                      : undefined,
                    externalUrl: `https://music.163.com/#/album?id=${al.id}`,
                  },
                  count,
                );
                count += 1;
              }
            } else {
              for (const pl of json.result?.playlists ?? []) {
                if (!pl.id || !pl.name) continue;
                pushPlaylist(
                  {
                    id: String(pl.id),
                    title: pl.name,
                    creator: pl.creator?.nickname || undefined,
                    provider: 'netease',
                    coverUrl: toHttps(pl.coverImgUrl),
                    trackCount: pl.trackCount,
                    externalUrl: `https://music.163.com/#/playlist?id=${pl.id}`,
                  },
                  count,
                );
                count += 1;
              }
            }
            providerStatus.netease = { ok: true, count, ms: Date.now() - t0 };
          } catch (err) {
            providerStatus.netease = {
              ok: false,
              count: 0,
              ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            };
          } finally {
            cleanup();
          }
        })(),
      );
    }

    // Deezer Entities
    if (isSelectedAndEnabled('deezer', useFilter)) {
      tasks.push(
        (async () => {
          const t0 = Date.now();
          const { signal, cleanup } = withTimeout(opts.signal, 6000);
          try {
            const res = await fetch(
              `https://api.deezer.com/search/${type}?q=${encodeURIComponent(trimmed)}&limit=15`,
              { signal },
            );
            if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
            const json = (await res.json()) as {
              data?: Array<{
                id?: number;
                name?: string;
                title?: string;
                link?: string;
                nb_album?: number;
                nb_tracks?: number;
                picture_big?: string;
                picture_medium?: string;
                cover_big?: string;
                cover_medium?: string;
                artist?: { name?: string };
                user?: { name?: string };
              }>;
            };
            let count = 0;
            for (const d of json.data ?? []) {
              if (!d.id) continue;
              if (type === 'artist' && d.name) {
                pushArtist(
                  {
                    id: String(d.id),
                    name: d.name,
                    provider: 'deezer',
                    coverUrl: d.picture_big || d.picture_medium || undefined,
                    subtitle: d.nb_album ? `${d.nb_album} Albums` : undefined,
                    externalUrl: d.link,
                  },
                  count,
                );
                count += 1;
              } else if (type === 'album' && d.title) {
                pushAlbum(
                  {
                    id: String(d.id),
                    title: d.title,
                    artists: d.artist?.name ? [d.artist.name] : ['Deezer'],
                    provider: 'deezer',
                    coverUrl: d.cover_big || d.cover_medium || undefined,
                    trackCount: d.nb_tracks,
                    externalUrl: d.link,
                  },
                  count,
                );
                count += 1;
              } else if (type === 'playlist' && d.title) {
                pushPlaylist(
                  {
                    id: String(d.id),
                    title: d.title,
                    creator: d.user?.name || undefined,
                    provider: 'deezer',
                    coverUrl: d.picture_big || d.picture_medium || undefined,
                    trackCount: d.nb_tracks,
                    externalUrl: d.link,
                  },
                  count,
                );
                count += 1;
              }
            }
            providerStatus.deezer = { ok: true, count, ms: Date.now() - t0 };
          } catch (err) {
            providerStatus.deezer = {
              ok: false,
              count: 0,
              ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            };
          } finally {
            cleanup();
          }
        })(),
      );
    }

    // Apple Music Entities (artist & album)
    if (
      isSelectedAndEnabled('apple', useFilter) &&
      (type === 'artist' || type === 'album')
    ) {
      tasks.push(
        (async () => {
          const t0 = Date.now();
          const { signal, cleanup } = withTimeout(opts.signal, 6000);
          try {
            const prov = registry.getProvider('apple')!;
            const state = registry.getResolvedState(prov);
            const sf = resolveAppleSf(trimmed, state.config);
            const entity = type === 'artist' ? 'musicArtist' : 'album';
            const res = await fetch(
              `https://itunes.apple.com/search?term=${encodeURIComponent(trimmed)}&media=music&entity=${entity}&country=${encodeURIComponent(sf)}&limit=15`,
              { signal },
            );
            if (!res.ok) throw new Error(`Apple HTTP ${res.status}`);
            const json = (await res.json()) as {
              results?: Array<{
                artistId?: number;
                artistName?: string;
                artistLinkUrl?: string;
                primaryGenreName?: string;
                collectionId?: number;
                collectionName?: string;
                collectionViewUrl?: string;
                artworkUrl100?: string;
                trackCount?: number;
                releaseDate?: string;
              }>;
            };
            let count = 0;
            for (const r of json.results ?? []) {
              if (type === 'artist' && r.artistId && r.artistName) {
                pushArtist(
                  {
                    id: String(r.artistId),
                    name: r.artistName,
                    provider: 'apple',
                    subtitle: r.primaryGenreName || 'Apple Music',
                    externalUrl: r.artistLinkUrl,
                  },
                  count,
                );
                count += 1;
              } else if (type === 'album' && r.collectionId && r.collectionName) {
                pushAlbum(
                  {
                    id: String(r.collectionId),
                    title: r.collectionName,
                    artists: r.artistName ? [r.artistName] : ['Apple Music'],
                    provider: 'apple',
                    coverUrl: r.artworkUrl100
                      ? r.artworkUrl100.replace('100x100bb', '600x600bb')
                      : undefined,
                    trackCount: r.trackCount,
                    releaseDate: r.releaseDate
                      ? r.releaseDate.slice(0, 10)
                      : undefined,
                    externalUrl: r.collectionViewUrl,
                  },
                  count,
                );
                count += 1;
              }
            }
            providerStatus.apple = { ok: true, count, ms: Date.now() - t0 };
          } catch (err) {
            providerStatus.apple = {
              ok: false,
              count: 0,
              ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            };
          } finally {
            cleanup();
          }
        })(),
      );
    }

    // QQ Music Entities
    if (isSelectedAndEnabled('qqmusic', useFilter)) {
      tasks.push(
        (async () => {
          const t0 = Date.now();
          const { signal, cleanup } = withTimeout(opts.signal, 6000);
          try {
            const prov = registry.getProvider('qqmusic')!;
            const state = registry.getResolvedState(prov);
            const cookie =
              typeof state.config.cookie === 'string'
                ? state.config.cookie.trim()
                : '';
            let count = 0;

            if (type === 'artist') {
              const res = await fetch(
                `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(trimmed)}&format=json`,
                {
                  headers: {
                    ...QQ_HEADERS,
                    ...(cookie ? { Cookie: cookie } : {}),
                  },
                  signal,
                },
              );
              if (!res.ok) throw new Error(`QQ smartbox HTTP ${res.status}`);
              const json = (await res.json()) as {
                data?: {
                  singer?: {
                    itemlist?: Array<{ mid?: string; name?: string; pic?: string }>;
                  };
                };
              };
              for (const s of json.data?.singer?.itemlist ?? []) {
                if (!s.name) continue;
                pushArtist(
                  {
                    id: s.mid || s.name,
                    name: s.name,
                    provider: 'qqmusic',
                    coverUrl: toHttps(s.pic),
                    subtitle: 'QQ音乐',
                    externalUrl: s.mid
                      ? `https://y.qq.com/n/ryqq/singer/${s.mid}`
                      : undefined,
                  },
                  count,
                );
                count += 1;
              }
            } else {
              const searchType = type === 'album' ? 8 : 3;
              const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
                method: 'POST',
                headers: {
                  ...QQ_HEADERS,
                  'Content-Type': 'application/json',
                  ...(cookie ? { Cookie: cookie } : {}),
                },
                body: JSON.stringify({
                  req: {
                    module: 'music.search.SearchCgiService',
                    method: 'DoSearchForQQMusicDesktop',
                    param: {
                      query: trimmed,
                      search_type: searchType,
                      num_per_page: 15,
                      page_num: 1,
                    },
                  },
                }),
                signal,
              });
              if (!res.ok) throw new Error(`QQ Music HTTP ${res.status}`);
              const json = (await res.json()) as {
                req?: {
                  data?: {
                    body?: {
                      album?: {
                        list?: Array<{
                          albumMID?: string;
                          albumName?: string;
                          albumPic?: string;
                          publicTime?: string;
                          song_count?: number;
                          singer_list?: Array<{ name?: string }>;
                        }>;
                      };
                      songlist?: {
                        list?: Array<{
                          dissid?: string;
                          dissname?: string;
                          imgurl?: string;
                          song_count?: number;
                          creator?: { name?: string };
                        }>;
                      };
                    };
                  };
                };
              };
              if (type === 'album') {
                for (const al of json.req?.data?.body?.album?.list ?? []) {
                  if (!al.albumMID || !al.albumName) continue;
                  const arts =
                    al.singer_list
                      ?.map((x) => x.name?.trim() ?? '')
                      .filter(Boolean) ?? [];
                  pushAlbum(
                    {
                      id: al.albumMID,
                      title: al.albumName,
                      artists: arts.length > 0 ? arts : ['QQ音乐'],
                      provider: 'qqmusic',
                      coverUrl:
                        toHttps(al.albumPic) ||
                        `https://y.gtimg.cn/music/photo_new/T002R500x500M000${al.albumMID}.jpg`,
                      trackCount: al.song_count,
                      releaseDate: al.publicTime || undefined,
                      externalUrl: `https://y.qq.com/n/ryqq/albumDetail/${al.albumMID}`,
                    },
                    count,
                  );
                  count += 1;
                }
              } else {
                for (const pl of json.req?.data?.body?.songlist?.list ?? []) {
                  if (!pl.dissid || !pl.dissname) continue;
                  pushPlaylist(
                    {
                      id: pl.dissid,
                      title: pl.dissname,
                      creator: pl.creator?.name || undefined,
                      provider: 'qqmusic',
                      coverUrl: toHttps(pl.imgurl),
                      trackCount: pl.song_count,
                      externalUrl: `https://y.qq.com/n/ryqq/playlist/${pl.dissid}`,
                    },
                    count,
                  );
                  count += 1;
                }
              }
            }
            providerStatus.qqmusic = { ok: true, count, ms: Date.now() - t0 };
          } catch (err) {
            providerStatus.qqmusic = {
              ok: false,
              count: 0,
              ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            };
          } finally {
            cleanup();
          }
        })(),
      );
    }

    return tasks;
  };

  // Run selected entity-capable providers; if none match (e.g. Bilibili-only), fall back to all enabled entity providers.
  let tasks = buildProviderTasks(true);
  if (tasks.length === 0 && filterSet) {
    tasks = buildProviderTasks(false);
  }

  await Promise.all(tasks);

  const artists = scoredArtists
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
  const albums = scoredAlbums
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
  const playlists = scoredPlaylists
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);

  const response: SearchEntityResponse = {
    query,
    type,
    ...(type === 'artist' ? { artists } : {}),
    ...(type === 'album' ? { albums } : {}),
    ...(type === 'playlist' ? { playlists } : {}),
    providerStatus,
    elapsedMs: Date.now() - startedAt,
  };

  const hasResults =
    artists.length > 0 || albums.length > 0 || playlists.length > 0;
  if (hasResults) {
    db.setCache(cacheKey, response, 5 * 60 * 1000);
  }
  return response;
}

export async function getSearchEntityTracks(
  registry: ProviderRegistry,
  db: M3Database,
  provider: ProviderId,
  type: 'artist' | 'album' | 'playlist',
  id: string,
  titleHint?: string,
  signal?: AbortSignal,
): Promise<SearchEntityTracksResponse> {
  const cacheKey = `entity_tracks_v1:${provider}:${type}:${id}`;
  const cached = db.getCache<SearchEntityTracksResponse>(cacheKey);
  if (cached) return cached;

  let title = titleHint || id;
  let subtitle: string | undefined;
  let coverUrl: string | undefined;
  let tracks: CanonicalTrack[] = [];

  if (provider === 'local') {
    const all = db.listLocalTracks(undefined, 1000);
    const needle = id.trim().toLowerCase();
    const matched = all.filter((rec) =>
      type === 'album'
        ? (rec.album ?? '').trim().toLowerCase() === needle
        : rec.artists.some((a) => a.trim().toLowerCase() === needle),
    );
    tracks = matched.map((r) => buildCanonicalTrack([localRecordToVariant(r)]));
    coverUrl = tracks[0]?.coverUrl;
    subtitle = `${tracks.length} 首`;
  } else if (provider === 'netease') {
    if (type === 'album') {
      const res = await fetch(
        `https://music.163.com/api/album/${encodeURIComponent(id)}`,
        { headers: NETEASE_HEADERS, signal },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          album?: {
            name?: string;
            picUrl?: string;
            artist?: { name?: string };
            songs?: Array<{
              id?: number;
              name?: string;
              duration?: number;
              artists?: Array<{ name?: string }>;
            }>;
          };
        };
        title = json.album?.name || title;
        subtitle = json.album?.artist?.name || undefined;
        coverUrl = toHttps(json.album?.picUrl);
        tracks = (json.album?.songs ?? [])
          .filter((s) => s.id && s.name)
          .map((s) =>
            buildCanonicalTrack([
              {
                provider: 'netease',
                providerTrackId: String(s.id),
                title: s.name!,
                artists: s.artists?.map((a) => a.name ?? '').filter(Boolean) ?? [
                  subtitle || '网易云音乐',
                ],
                album: title,
                coverUrl,
                durationMs: s.duration || undefined,
                playbackKind: 'external',
                externalUrl: `https://music.163.com/#/song?id=${s.id}`,
                versionTag: detectTrackVersion(s.name!, title),
              },
            ]),
          );
      }
    } else if (type === 'playlist') {
      const res = await fetch(
        `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(id)}`,
        { headers: NETEASE_HEADERS, signal },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          playlist?: {
            name?: string;
            coverImgUrl?: string;
            creator?: { nickname?: string };
            tracks?: Array<{
              id?: number;
              name?: string;
              dt?: number;
              ar?: Array<{ name?: string }>;
              al?: { name?: string; picUrl?: string };
            }>;
          };
        };
        title = json.playlist?.name || title;
        subtitle = json.playlist?.creator?.nickname || undefined;
        coverUrl = toHttps(json.playlist?.coverImgUrl);
        tracks = (json.playlist?.tracks ?? [])
          .filter((s) => s.id && s.name)
          .slice(0, 60)
          .map((s) =>
            buildCanonicalTrack([
              {
                provider: 'netease',
                providerTrackId: String(s.id),
                title: s.name!,
                artists: s.ar?.map((a) => a.name ?? '').filter(Boolean) ?? [
                  '网易云音乐',
                ],
                album: s.al?.name || undefined,
                coverUrl: toHttps(s.al?.picUrl) || coverUrl,
                durationMs: s.dt || undefined,
                playbackKind: 'external',
                externalUrl: `https://music.163.com/#/song?id=${s.id}`,
                versionTag: detectTrackVersion(s.name!, s.al?.name),
              },
            ]),
          );
      }
    } else if (type === 'artist') {
      const res = await fetch(
        `https://music.163.com/api/artist/${encodeURIComponent(id)}`,
        { headers: NETEASE_HEADERS, signal },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          artist?: { name?: string; picUrl?: string };
          hotSongs?: Array<{
            id?: number;
            name?: string;
            duration?: number;
            artists?: Array<{ name?: string }>;
            album?: { name?: string; picUrl?: string };
          }>;
        };
        title = json.artist?.name || title;
        coverUrl = toHttps(json.artist?.picUrl);
        subtitle = '热门单曲';
        tracks = (json.hotSongs ?? [])
          .filter((s) => s.id && s.name)
          .map((s) =>
            buildCanonicalTrack([
              {
                provider: 'netease',
                providerTrackId: String(s.id),
                title: s.name!,
                artists: s.artists?.map((a) => a.name ?? '').filter(Boolean) ?? [
                  title,
                ],
                album: s.album?.name || undefined,
                coverUrl: toHttps(s.album?.picUrl) || coverUrl,
                durationMs: s.duration || undefined,
                playbackKind: 'external',
                externalUrl: `https://music.163.com/#/song?id=${s.id}`,
                versionTag: detectTrackVersion(s.name!, s.album?.name),
              },
            ]),
          );
      }
    }
  } else if (provider === 'apple') {
    const appleProv = registry.getProvider('apple');
    const appleCfg = appleProv ? registry.getResolvedState(appleProv).config : {};
    const loggedIn = hasAppleAuth(appleCfg);
    const sf = resolveAppleSf(title, appleCfg);
    const res = await fetch(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&country=${encodeURIComponent(sf)}&entity=song&limit=50`,
      { signal },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        results?: Array<{
          wrapperType?: string;
          collectionName?: string;
          artistName?: string;
          artworkUrl100?: string;
          trackId?: number;
          trackName?: string;
          previewUrl?: string;
          trackTimeMillis?: number;
          trackViewUrl?: string;
          releaseDate?: string;
        }>;
      };
      const rows = json.results ?? [];
      const header = rows[0];
      title = header?.collectionName || header?.artistName || title;
      subtitle = header?.artistName || undefined;
      coverUrl = header?.artworkUrl100
        ? header.artworkUrl100.replace('100x100bb', '600x600bb')
        : undefined;
      tracks = rows
        .filter((s) => s.wrapperType === 'track' && s.trackId && s.trackName)
        .map((s) =>
          buildCanonicalTrack([
            {
              provider: 'apple',
              providerTrackId: String(s.trackId),
              title: s.trackName!,
              artists: s.artistName ? [s.artistName] : ['Apple Music'],
              album: s.collectionName || undefined,
              coverUrl: s.artworkUrl100
                ? s.artworkUrl100.replace('100x100bb', '600x600bb')
                : coverUrl,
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
              versionTag: detectTrackVersion(s.trackName!, s.collectionName),
            },
          ]),
        );
    }
  } else if (provider === 'deezer') {
    const endpoint =
      type === 'artist'
        ? `https://api.deezer.com/artist/${encodeURIComponent(id)}/top?limit=25`
        : type === 'album'
          ? `https://api.deezer.com/album/${encodeURIComponent(id)}/tracks?limit=50`
          : `https://api.deezer.com/playlist/${encodeURIComponent(id)}/tracks?limit=50`;
    const res = await fetch(endpoint, { signal });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{
          id?: number;
          title?: string;
          duration?: number;
          preview?: string;
          link?: string;
          artist?: { name?: string };
          album?: { title?: string; cover_big?: string; cover_medium?: string };
        }>;
      };
      tracks = (json.data ?? [])
        .filter((t) => t.id && t.title)
        .map((t) =>
          buildCanonicalTrack([
            {
              provider: 'deezer',
              providerTrackId: String(t.id),
              title: t.title!,
              artists: t.artist?.name ? [t.artist.name] : ['Deezer'],
              album: t.album?.title || (type === 'album' ? title : undefined),
              coverUrl:
                t.album?.cover_big || t.album?.cover_medium || undefined,
              durationMs:
                typeof t.duration === 'number' && t.duration > 0
                  ? t.duration * 1000
                  : undefined,
              playbackKind: t.preview ? 'preview' : 'external',
              previewUrl: t.preview || undefined,
              externalUrl: t.link || `https://www.deezer.com/track/${t.id}`,
              qualityLabel: t.preview ? '30s MP3 试听' : 'Deezer 目录',
              versionTag: detectTrackVersion(t.title!, t.album?.title),
            },
          ]),
        );
      coverUrl = tracks[0]?.coverUrl;
    }
  } else if (provider === 'qqmusic') {
    const qqProv = registry.getProvider('qqmusic');
    const qqCfg = qqProv ? registry.getResolvedState(qqProv).config : {};
    const loggedIn = hasQQAuth(qqCfg);
    const cookie = typeof qqCfg.cookie === 'string' ? qqCfg.cookie.trim() : '';

    if (type === 'album') {
      const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        headers: {
          ...QQ_HEADERS,
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({
          albumSonglist: {
            module: 'music.musichallAlbum.AlbumSongList',
            method: 'GetAlbumSongList',
            param: { albumMid: id, begin: 0, num: 60, order: 2 },
          },
        }),
        signal,
      });
      if (res.ok) {
        const json = (await res.json()) as {
          albumSonglist?: {
            data?: {
              songList?: Array<{
                songInfo?: {
                  mid?: string;
                  name?: string;
                  title?: string;
                  interval?: number;
                  singer?: Array<{ name?: string }>;
                  album?: { name?: string; mid?: string };
                };
              }>;
            };
          };
        };
        coverUrl = `https://y.gtimg.cn/music/photo_new/T002R500x500M000${id}.jpg`;
        tracks = (json.albumSonglist?.data?.songList ?? [])
          .map((item) => item.songInfo)
          .filter((s): s is NonNullable<typeof s> => Boolean(s?.mid && (s.name || s.title)))
          .map((s) =>
            buildCanonicalTrack([
              {
                provider: 'qqmusic',
                providerTrackId: s.mid!,
                title: s.name || s.title!,
                artists: s.singer?.map((x) => x.name ?? '').filter(Boolean) ?? [
                  'QQ音乐',
                ],
                album: s.album?.name || title,
                coverUrl: s.album?.mid
                  ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${s.album.mid}.jpg`
                  : coverUrl,
                durationMs:
                  typeof s.interval === 'number' && s.interval > 0
                    ? s.interval * 1000
                    : undefined,
                playbackKind: loggedIn ? 'direct' : 'external',
                streamUrl: `/api/stream/qqmusic/${encodeURIComponent(s.mid!)}`,
                externalUrl: `https://y.qq.com/n/ryqq/songDetail/${s.mid}`,
                qualityLabel: loggedIn ? 'QQ 音频' : undefined,
                versionTag: detectTrackVersion(s.name || s.title!, s.album?.name),
              },
            ]),
          );
      }
    } else if (type === 'playlist') {
      const url = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(id)}&format=json`;
      const res = await fetch(url, {
        headers: { ...QQ_HEADERS, ...(cookie ? { Cookie: cookie } : {}) },
        signal,
      });
      if (res.ok) {
        const json = (await res.json()) as {
          cdlist?: Array<{
            dissname?: string;
            nick?: string;
            logo?: string;
            songlist?: Array<{
              songmid?: string;
              songname?: string;
              interval?: number;
              singer?: Array<{ name?: string }>;
              albumname?: string;
              albummid?: string;
            }>;
          }>;
        };
        const cd = json.cdlist?.[0];
        if (cd) {
          title = cd.dissname || title;
          subtitle = cd.nick || undefined;
          coverUrl = toHttps(cd.logo);
          tracks = (cd.songlist ?? [])
            .filter((s) => s.songmid && s.songname)
            .slice(0, 60)
            .map((s) =>
              buildCanonicalTrack([
                {
                  provider: 'qqmusic',
                  providerTrackId: s.songmid!,
                  title: s.songname!,
                  artists: s.singer?.map((x) => x.name ?? '').filter(Boolean) ?? [
                    'QQ音乐',
                  ],
                  album: s.albumname || undefined,
                  coverUrl: s.albummid
                    ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${s.albummid}.jpg`
                    : coverUrl,
                  durationMs:
                    typeof s.interval === 'number' && s.interval > 0
                      ? s.interval * 1000
                      : undefined,
                  playbackKind: loggedIn ? 'direct' : 'external',
                  streamUrl: `/api/stream/qqmusic/${encodeURIComponent(s.songmid!)}`,
                  externalUrl: `https://y.qq.com/n/ryqq/songDetail/${s.songmid}`,
                  qualityLabel: loggedIn ? 'QQ 音频' : undefined,
                  versionTag: detectTrackVersion(s.songname!, s.albumname),
                },
              ]),
            );
        }
      }
    } else if (type === 'artist') {
      const searchRes = await unifiedSearch(registry, db, titleHint || id, {
        providers: ['qqmusic'],
        limitPerProvider: 25,
        signal,
      });
      tracks = searchRes.tracks;
      coverUrl = tracks[0]?.coverUrl;
      subtitle = '代表作品';
    }
  } else if (provider === 'ytmusic') {
    const ytmProv = registry.getProvider('ytmusic');
    const ytmCfg = ytmProv ? registry.getResolvedState(ytmProv).config : {};
    const cookie =
      typeof ytmCfg.cookie === 'string' ? ytmCfg.cookie.trim() : '';
    const res = await fetch(
      'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false',
      {
        method: 'POST',
        headers: buildYtmHeaders(cookie),
        body: JSON.stringify({
          context: { client: YTM_ENTITY_CLIENT },
          browseId: id,
        }),
        signal,
      },
    );
    if (res.ok) {
      const parsed = parseYtmBrowseResponse(
        await res.json(),
        type,
        id,
        titleHint,
      );
      title = parsed.title;
      subtitle = parsed.subtitle;
      coverUrl = parsed.coverUrl;
      tracks = parsed.tracks;
    }
  }

  // Fallback for artist lookup when artist ID endpoint fails or returns empty
  if (tracks.length === 0 && (type === 'artist' || provider === 'ytmusic') && (titleHint || title)) {
    const searchRes = await unifiedSearch(registry, db, titleHint || title, {
      providers: [provider],
      limitPerProvider: 25,
      signal,
    });
    tracks = searchRes.tracks;
    coverUrl = coverUrl || tracks[0]?.coverUrl;
  }

  // Normalize uin untouched warning guard if unused
  void extractQQUin;

  const response: SearchEntityTracksResponse = {
    type,
    provider,
    id,
    title,
    subtitle,
    coverUrl,
    tracks,
  };
  if (tracks.length > 0) {
    db.setCache(cacheKey, response, 5 * 60 * 1000);
  }
  return response;
}
