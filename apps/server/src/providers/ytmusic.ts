import crypto from 'node:crypto';
import {
  mergeLyricLayers,
  type CanonicalTrack,
  type CloudPlaylistSummary,
  type LyricBundle,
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

const YTM_CLIENT = {
  clientName: 'WEB_REMIX',
  clientVersion: '1.20250101.01.00',
  hl: 'zh-CN',
  gl: 'US',
};

const YTM_IOS_CLIENT = {
  clientName: 'IOS',
  clientVersion: '20.10.4',
  deviceMake: 'Apple',
  deviceModel: 'iPhone16,2',
  osName: 'iPhone',
  osVersion: '18.3.2.22D82',
  hl: 'zh-CN',
  gl: 'US',
};

const YTM_TV_CLIENT = {
  clientName: 'TVHTML5',
  clientVersion: '7.20250101.16.00',
  hl: 'zh-CN',
  gl: 'US',
};

const YTM_ANDROID_VR_CLIENT = {
  clientName: 'ANDROID_VR',
  clientVersion: '1.60.19',
  deviceMake: 'Oculus',
  deviceModel: 'Quest 3',
  osName: 'Android',
  osVersion: '12L',
  androidSdkVersion: 32,
  hl: 'zh-CN',
  gl: 'US',
};

interface CachedYtStream {
  url: string;
  mimeType: string;
  expiresAt: number;
}

const ytStreamCache = new Map<string, CachedYtStream>();

export function extractCookieValue(cookie: string, name: string): string | null {
  const parts = cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      const v = part.slice(idx + 1).trim();
      return v || null;
    }
  }
  return null;
}

export function computeSapisidHash(
  sapisid: string,
  origin = 'https://music.youtube.com',
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  const digest = crypto
    .createHash('sha1')
    .update(`${timestampSec} ${sapisid} ${origin}`)
    .digest('hex');
  return `SAPISIDHASH ${timestampSec}_${digest}`;
}

function getYtmCookie(config: Record<string, unknown>): string {
  return typeof config.cookie === 'string' ? config.cookie.trim() : '';
}

function getYtmSapisid(cookie: string): string | null {
  return (
    extractCookieValue(cookie, 'SAPISID') ||
    extractCookieValue(cookie, '__Secure-3PAPISID') ||
    extractCookieValue(cookie, '__Secure-1PAPISID')
  );
}

export function hasYtmOAuth(config: Record<string, unknown>): boolean {
  const access =
    typeof config.oauthAccessToken === 'string' &&
    config.oauthAccessToken.trim().length > 0;
  const refresh =
    typeof config.oauthRefreshToken === 'string' &&
    config.oauthRefreshToken.trim().length > 0;
  return access || refresh;
}

export async function refreshGoogleOAuthToken(
  config: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ accessToken: string; expiresAt: number } | null> {
  const refreshToken =
    typeof config.oauthRefreshToken === 'string'
      ? config.oauthRefreshToken.trim()
      : '';
  const clientId =
    typeof config.clientId === 'string' ? config.clientId.trim() : '';
  const clientSecret =
    typeof config.clientSecret === 'string' ? config.clientSecret.trim() : '';
  if (!refreshToken || !clientId) return null;

  const params = new URLSearchParams({
    client_id: clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (clientSecret) {
    params.set('client_secret', clientSecret);
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    signal,
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) return null;
  return {
    accessToken: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
}

export function buildYtmHeaders(cookie?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: 'https://music.youtube.com',
    Referer: 'https://music.youtube.com/',
    'User-Agent': DEFAULT_USER_AGENT,
  };
  const trimmed = cookie?.trim();
  if (trimmed) {
    headers.Cookie = trimmed;
    const sapisid = getYtmSapisid(trimmed);
    if (sapisid) {
      headers.Authorization = computeSapisidHash(
        sapisid,
        'https://music.youtube.com',
      );
      headers['X-Origin'] = 'https://music.youtube.com';
    }
  }
  return headers;
}

interface YouTubePlayerClientSpec {
  client: Record<string, string | number>;
  userAgent: string;
  useCookie: boolean;
}

function buildPlayerHeaders(userAgent: string, cookie?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': userAgent,
  };
  if (cookie) {
    headers.Cookie = cookie;
    const sapisid = getYtmSapisid(cookie);
    if (sapisid) {
      headers.Authorization = computeSapisidHash(
        sapisid,
        'https://www.youtube.com',
      );
      headers.Origin = 'https://www.youtube.com';
      headers['X-Origin'] = 'https://www.youtube.com';
    }
  }
  return headers;
}

export async function resolveYouTubeAudioStream(
  videoId: string,
  config: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ url: string; mimeType: string } | { error: string; status: number }> {
  const cookie = getYtmCookie(config);
  const cacheKey = `${videoId}:${cookie ? 1 : 0}`;
  const cached = ytStreamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: cached.url, mimeType: cached.mimeType };
  }

  const iosUa =
    'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';
  const androidVrUa =
    'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';

  const attempts: YouTubePlayerClientSpec[] = cookie
    ? [
        { client: YTM_TV_CLIENT, userAgent: DEFAULT_USER_AGENT, useCookie: true },
        { client: YTM_IOS_CLIENT, userAgent: iosUa, useCookie: true },
        { client: YTM_ANDROID_VR_CLIENT, userAgent: androidVrUa, useCookie: false },
      ]
    : [
        { client: YTM_IOS_CLIENT, userAgent: iosUa, useCookie: false },
        { client: YTM_ANDROID_VR_CLIENT, userAgent: androidVrUa, useCookie: false },
      ];

  let sawLoginRequired = false;
  let lastReason = '';
  let lastHttpStatus: number | null = null;

  // Race client attempts in parallel so a blocked/slow client never stalls resolution
  const raceController = new AbortController();
  const onParentAbort = () => raceController.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      raceController.abort(signal.reason);
    } else {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const raceTimer = setTimeout(() => {
    raceController.abort(
      new DOMException('YouTube stream resolve timed out', 'TimeoutError'),
    );
  }, 4500);

  let winner: { url: string; mimeType: string } | null = null;

  try {
    await new Promise<void>((resolveRace) => {
      let remaining = attempts.length;
      const doneOne = () => {
        remaining -= 1;
        if (remaining <= 0) resolveRace();
      };

      for (const attempt of attempts) {
        void (async () => {
          try {
            const res = await fetch(
              'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
              {
                method: 'POST',
                headers: buildPlayerHeaders(
                  attempt.userAgent,
                  attempt.useCookie ? cookie : undefined,
                ),
                body: JSON.stringify({
                  context: { client: attempt.client },
                  videoId,
                }),
                signal: raceController.signal,
              },
            );
            if (!res.ok) {
              lastHttpStatus = res.status;
              return;
            }

            const json = (await res.json()) as {
              playabilityStatus?: { status?: string; reason?: string };
              streamingData?: {
                adaptiveFormats?: Array<{
                  url?: string;
                  mimeType?: string;
                  bitrate?: number;
                }>;
              };
            };

            if (json.playabilityStatus?.status === 'LOGIN_REQUIRED') {
              sawLoginRequired = true;
            }
            if (json.playabilityStatus?.reason) {
              lastReason = json.playabilityStatus.reason;
            } else if (
              json.playabilityStatus?.status &&
              json.playabilityStatus.status !== 'OK'
            ) {
              lastReason = json.playabilityStatus.status;
            }

            const formats = (json.streamingData?.adaptiveFormats ?? []).filter(
              (f) => f.mimeType?.startsWith('audio/') && Boolean(f.url),
            );
            formats.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
            const best =
              formats.find((f) => f.mimeType?.startsWith('audio/mp4')) ??
              formats[0];

            if (best?.url && !winner) {
              const mimeType = best.mimeType?.split(';')[0]?.trim() || 'audio/mp4';
              winner = { url: best.url, mimeType };
              raceController.abort();
              resolveRace();
            }
          } catch {
            // ignore individual client failure/abort
          } finally {
            doneOne();
          }
        })();
      }
    });
  } finally {
    clearTimeout(raceTimer);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }

  const resolvedWinner = winner as { url: string; mimeType: string } | null;
  if (resolvedWinner) {
    ytStreamCache.set(cacheKey, {
      ...resolvedWinner,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    return resolvedWinner;
  }

  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error('YouTube stream resolve aborted');
  }

  if (sawLoginRequired) {
    const oauth = hasYtmOAuth(config);
    return {
      error:
        oauth && !cookie
          ? 'YouTube 触发人机验证：Google OAuth 仅用于账号授权，请在设置补充浏览器 Cookie/cURL 或切换网络节点'
          : cookie
            ? 'YouTube Cookie 已失效或当前网络受限，请重新粘贴浏览器 Cookie/cURL 或外链播放'
            : '当前网络触发 YouTube 人机验证，请在设置粘贴浏览器 Cookie/cURL 或切换网络节点',
      status: 403,
    };
  }

  if (!lastReason && lastHttpStatus !== null) {
    throw new Error(`YouTube player HTTP ${lastHttpStatus}`);
  }

  return {
    error: lastReason || 'YouTube 未返回可用音频流',
    status: 403,
  };
}

function parseDurationToMs(text: string): number | undefined {
  const trimmed = text.trim();
  const match = trimmed.match(/^(\d{1,2}:)?(\d{1,2}):(\d{2})$/);
  if (!match) return undefined;
  const hours = match[1] ? Number.parseInt(match[1].replace(':', ''), 10) : 0;
  const mins = Number.parseInt(match[2], 10);
  const secs = Number.parseInt(match[3], 10);
  return (hours * 3600 + mins * 60 + secs) * 1000;
}

interface YTTextRun {
  text?: string;
}

interface YTFlexColumn {
  musicResponsiveListItemFlexColumnRenderer?: {
    text?: { runs?: YTTextRun[] };
  };
}

interface YTShelfItem {
  musicResponsiveListItemRenderer?: {
    playlistItemData?: { videoId?: string };
    overlay?: {
      musicItemThumbnailOverlayRenderer?: {
        content?: {
          musicPlayButtonRenderer?: {
            playNavigationEndpoint?: {
              watchEndpoint?: { videoId?: string };
            };
          };
        };
      };
    };
    thumbnail?: {
      musicThumbnailRenderer?: {
        thumbnail?: {
          thumbnails?: Array<{ url?: string; width?: number }>;
        };
      };
    };
    flexColumns?: YTFlexColumn[];
    fixedColumns?: Array<{
      musicResponsiveListItemFixedColumnRenderer?: {
        text?: { runs?: YTTextRun[] };
      };
    }>;
  };
  musicTwoRowItemRenderer?: {
    title?: { runs?: YTTextRun[] };
    subtitle?: { runs?: YTTextRun[] };
    navigationEndpoint?: { watchEndpoint?: { videoId?: string } };
    thumbnailRenderer?: {
      musicThumbnailRenderer?: {
        thumbnail?: {
          thumbnails?: Array<{ url?: string; width?: number }>;
        };
      };
    };
  };
}

function parseYtmMetaParts(
  metaString: string,
  extraAlbum?: string,
): { artists: string[]; album?: string; durationMs?: number } {
  const parts = metaString
    .split('•')
    .map((p) => p.trim())
    .filter(
      (p) =>
        p &&
        !/^(?:歌曲|视频|Song|Video)$/i.test(p) &&
        !/^(?:播放次数|观看次数|[\d.,]+\s*[万亿KMkmb]?\s*(?:次播放|次观看|plays?|views?))/i.test(
          p,
        ),
    );

  let durationMs: number | undefined;
  if (parts.length > 0) {
    const maybeDur = parseDurationToMs(parts[parts.length - 1]);
    if (maybeDur !== undefined) {
      durationMs = maybeDur;
      parts.pop();
    }
  }

  const artistRaw = parts[0] || 'YouTube Music';
  const artists = artistRaw
    .split(/[,&、]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const album = parts[1] || extraAlbum?.trim() || undefined;
  return {
    artists: artists.length > 0 ? artists : ['YouTube Music'],
    album,
    durationMs,
  };
}

function upgradeYtmThumbUrl(rawUrl: string): string {
  if (
    rawUrl.includes('googleusercontent.com/') ||
    rawUrl.includes('ggpht.com/')
  ) {
    return rawUrl.replace(/=w\d+-h\d+-/, '=w544-h544-');
  }
  return rawUrl;
}

function resolveYtmThumbUrl(
  thumbnails: Array<{ url?: string; width?: number }> | undefined,
  videoId: string,
): string {
  const best = thumbnails?.[thumbnails.length - 1]?.url;
  return best
    ? upgradeYtmThumbUrl(best)
    : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function parseYtmShelfItem(entry: YTShelfItem): SourceVariant | null {
  const r = entry.musicResponsiveListItemRenderer;
  if (r) {
    const videoId =
      r.playlistItemData?.videoId ||
      r.overlay?.musicItemThumbnailOverlayRenderer?.content
        ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint
        ?.videoId;
    if (!videoId) return null;

    const title = (
      r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text
        ?.runs ?? []
    )
      .map((run) => run.text ?? '')
      .join('')
      .trim();
    if (!title) return null;

    const metaString = (
      r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text
        ?.runs ?? []
    )
      .map((run) => run.text ?? '')
      .join('')
      .trim();
    const col2 = (
      r.flexColumns?.[2]?.musicResponsiveListItemFlexColumnRenderer?.text
        ?.runs ?? []
    )
      .map((run) => run.text ?? '')
      .join('')
      .trim();
    const fixedDurText = (
      r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text
        ?.runs ?? []
    )
      .map((run) => run.text ?? '')
      .join('')
      .trim();

    const parsedMeta = parseYtmMetaParts(metaString, col2);
    const durationMs =
      parsedMeta.durationMs ??
      (fixedDurText ? parseDurationToMs(fixedDurText) : undefined);
    const bestThumb = resolveYtmThumbUrl(
      r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails,
      videoId,
    );

    return {
      provider: 'ytmusic',
      providerTrackId: videoId,
      title,
      artists: parsedMeta.artists,
      album: parsedMeta.album,
      coverUrl: bestThumb,
      durationMs,
      playbackKind: 'youtube',
      streamUrl: `/api/stream/ytmusic/${encodeURIComponent(videoId)}`,
      videoId,
      externalUrl: `https://music.youtube.com/watch?v=${videoId}`,
      qualityLabel: '完整音轨',
    };
  }

  const two = entry.musicTwoRowItemRenderer;
  if (two) {
    const videoId = two.navigationEndpoint?.watchEndpoint?.videoId;
    if (!videoId) return null;
    const title = (two.title?.runs ?? [])
      .map((run) => run.text ?? '')
      .join('')
      .trim();
    if (!title) return null;

    const metaString = (two.subtitle?.runs ?? [])
      .map((run) => run.text ?? '')
      .join('')
      .trim();
    const { artists, album, durationMs } = parseYtmMetaParts(metaString);
    const bestThumb = resolveYtmThumbUrl(
      two.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails,
      videoId,
    );

    return {
      provider: 'ytmusic',
      providerTrackId: videoId,
      title,
      artists,
      album,
      coverUrl: bestThumb,
      durationMs,
      playbackKind: 'youtube',
      streamUrl: `/api/stream/ytmusic/${encodeURIComponent(videoId)}`,
      videoId,
      externalUrl: `https://music.youtube.com/watch?v=${videoId}`,
      qualityLabel: '完整音轨',
    };
  }

  return null;
}

export const ytMusicProvider: MusicProvider = {
  manifest: {
    id: 'ytmusic',
    name: 'YouTube Music',
    shortName: 'YT',
    category: 'global',
    capabilities: ['search', 'stream', 'lyrics'],
    requiresConfig: false,
    supportsLogin: true,
    defaultEnabled: true,
    accentColor: '#ef4444',
    description:
      '支持全球正版音源直接音频流与内嵌播放，支持 Google OAuth / Cookie 账号登录与歌词获取。',
    configSchema: [
      {
        key: 'clientId',
        label: 'Google OAuth Client ID',
        type: 'text',
        placeholder: 'xxxx.apps.googleusercontent.com',
      },
      {
        key: 'clientSecret',
        label: 'Google OAuth Client Secret (可选)',
        type: 'password',
        placeholder: 'Desktop App 可留空',
      },
      {
        key: 'cookie',
        label: 'YouTube Cookie (可选)',
        type: 'password',
        placeholder: 'SAPISID=...; SID=...',
      },
    ],
  },

  isConfigured() {
    return true;
  },

  getAccountSummary(config) {
    const oauth = hasYtmOAuth(config);
    const cookie = getYtmCookie(config);
    const hasCookie = Boolean(cookie && getYtmSapisid(cookie));
    if (!oauth && !hasCookie) return { loggedIn: false };

    const displayName =
      typeof config.accountName === 'string' && config.accountName.trim()
        ? config.accountName.trim()
        : 'Google 账号';
    const rawDetail =
      typeof config.accountDetail === 'string' && config.accountDetail.trim()
        ? config.accountDetail.trim()
        : undefined;
    const detail =
      oauth && hasCookie
        ? !rawDetail || rawDetail === 'OAuth'
          ? 'OAuth · Cookie'
          : rawDetail
        : rawDetail ?? (oauth ? 'OAuth' : undefined);
    return { loggedIn: true, displayName, detail };
  },

  async verifyAccount(ctx: ProviderRuntimeContext) {
    const cookie = getYtmCookie(ctx.config);
    const hasCookie = Boolean(cookie && getYtmSapisid(cookie));
    let hasValidOAuth = false;

    if (hasYtmOAuth(ctx.config)) {
      let accessToken =
        typeof ctx.config.oauthAccessToken === 'string'
          ? ctx.config.oauthAccessToken.trim()
          : '';
      const expiresAt =
        typeof ctx.config.oauthExpiresAt === 'number'
          ? ctx.config.oauthExpiresAt
          : 0;
      if (!accessToken || (expiresAt > 0 && expiresAt < Date.now() + 60_000)) {
        const refreshed = await refreshGoogleOAuthToken(
          ctx.config,
          ctx.signal,
        ).catch(() => null);
        if (refreshed?.accessToken) {
          accessToken = refreshed.accessToken;
        }
      }

      if (accessToken) {
        hasValidOAuth = true;
        const oauthDetail = hasCookie ? 'OAuth · Cookie' : 'OAuth';
        try {
          const chRes = await fetch(
            'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
            {
              headers: { Authorization: `Bearer ${accessToken}` },
              signal: ctx.signal,
            },
          );
          if (chRes.ok) {
            const chJson = (await chRes.json()) as {
              items?: Array<{ snippet?: { title?: string } }>;
            };
            const title = chJson.items?.[0]?.snippet?.title?.trim();
            if (title) {
              return {
                loggedIn: true,
                displayName: title,
                detail: oauthDetail,
              };
            }
          }
        } catch {
          // fall through to Cookie menu or basic OAuth label
        }
        if (!hasCookie) {
          return {
            loggedIn: true,
            displayName: 'Google 账号',
            detail: 'OAuth',
          };
        }
      }
    }

    if (!hasCookie) {
      return { loggedIn: false };
    }

    const oauthDetail = hasValidOAuth ? 'OAuth · Cookie' : undefined;
    try {
      const res = await fetch(
        'https://music.youtube.com/youtubei/v1/account/account_menu?prettyPrint=false',
        {
          method: 'POST',
          headers: buildYtmHeaders(cookie),
          body: JSON.stringify({
            context: { client: YTM_CLIENT },
          }),
          signal: ctx.signal,
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          actions?: Array<{
            openPopupAction?: {
              popup?: {
                multiPageMenuRenderer?: {
                  header?: {
                    activeAccountHeaderRenderer?: {
                      accountName?: { runs?: YTTextRun[] };
                      channelHandle?: { runs?: YTTextRun[] };
                    };
                  };
                };
              };
            };
          }>;
        };
        const header =
          json?.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer
            ?.header?.activeAccountHeaderRenderer;
        const name = header?.accountName?.runs
          ?.map((r) => r.text ?? '')
          .join('')
          .trim();
        const handle = header?.channelHandle?.runs
          ?.map((r) => r.text ?? '')
          .join('')
          .trim();
        if (name) {
          return {
            loggedIn: true,
            displayName: name,
            detail: oauthDetail ?? (handle || undefined),
          };
        }
      }
    } catch {
      // fall through to SAPISID presence
    }

    return {
      loggedIn: true,
      displayName: 'Google 账号',
      ...(oauthDetail ? { detail: oauthDetail } : {}),
    };
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const page = Math.max(1, opts?.page ?? 1);
    const cursor = opts?.cursor?.trim();
    if (page > 1 && !cursor) {
      return { items: [], hasMore: false };
    }

    const cookie = getYtmCookie(ctx.config);
    const endpoint = cursor
      ? `https://music.youtube.com/youtubei/v1/search?prettyPrint=false&ctoken=${encodeURIComponent(cursor)}&continuation=${encodeURIComponent(cursor)}`
      : 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildYtmHeaders(cookie),
      body: JSON.stringify(
        cursor
          ? { context: { client: YTM_CLIENT }, continuation: cursor }
          : {
              context: { client: YTM_CLIENT },
              query,
              params: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
            },
      ),
      signal: ctx.signal,
    });

    if (!res.ok) {
      throw new Error(`YouTube Music search HTTP ${res.status}`);
    }

    type YtmShelfBlock = {
      contents?: YTShelfItem[];
      continuations?: Array<{
        nextContinuationData?: { continuation?: string };
      }>;
    };

    const json = (await res.json()) as {
      contents?: {
        tabbedSearchResultsRenderer?: {
          tabs?: Array<{
            tabRenderer?: {
              content?: {
                sectionListRenderer?: {
                  contents?: Array<{ musicShelfRenderer?: YtmShelfBlock }>;
                };
              };
            };
          }>;
        };
      };
      continuationContents?: {
        musicShelfContinuation?: YtmShelfBlock;
      };
    };

    let shelf: YtmShelfBlock | undefined;
    if (cursor) {
      shelf = json?.continuationContents?.musicShelfContinuation;
    } else {
      const sections =
        json?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer
          ?.content?.sectionListRenderer?.contents ?? [];
      shelf = sections.find((s) => s.musicShelfRenderer)?.musicShelfRenderer;
    }

    const items = (shelf?.contents ?? [])
      .map(parseYtmShelfItem)
      .filter((x): x is SourceVariant => x !== null)
      .slice(0, limit);
    const nextCursor =
      shelf?.continuations?.[0]?.nextContinuationData?.continuation?.trim();

    return {
      items,
      hasMore: Boolean(nextCursor),
      ...(nextCursor ? { nextCursor } : {}),
    };
  },

  async getRecommendations(
    ctx: ProviderRuntimeContext,
    limit = 20,
  ): Promise<ProviderRecommendationShelf[]> {
    const cookie = getYtmCookie(ctx.config);
    const res = await fetch(
      'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false',
      {
        method: 'POST',
        headers: buildYtmHeaders(cookie),
        body: JSON.stringify({
          context: { client: YTM_CLIENT },
          browseId: 'FEmusic_home',
        }),
        signal: ctx.signal,
      },
    );
    if (!res.ok) return [];

    const json = (await res.json()) as {
      contents?: {
        singleColumnBrowseResultsRenderer?: {
          tabs?: Array<{
            tabRenderer?: {
              content?: {
                sectionListRenderer?: {
                  contents?: Array<{
                    musicCarouselShelfRenderer?: {
                      header?: {
                        musicCarouselShelfBasicHeaderRenderer?: {
                          title?: { runs?: YTTextRun[] };
                        };
                      };
                      contents?: YTShelfItem[];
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
      json?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
        ?.content?.sectionListRenderer?.contents ?? [];

    const shelves: ProviderRecommendationShelf[] = [];
    for (let i = 0; i < sections.length; i += 1) {
      const car = sections[i]?.musicCarouselShelfRenderer;
      if (!car) continue;
      const title = (
        car.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs ?? []
      )
        .map((r) => r.text ?? '')
        .join('')
        .trim();
      if (!title) continue;

      const parsed = (car.contents ?? [])
        .map(parseYtmShelfItem)
        .filter((x): x is SourceVariant => x !== null)
        .slice(0, limit);

      if (parsed.length >= 2) {
        shelves.push({
          id: `yt_home_${i}`,
          title,
          items: parsed,
        });
      }
      if (shelves.length >= 3) break;
    }

    return shelves;
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const cookie = getYtmCookie(ctx.config);
    const headers = buildYtmHeaders(cookie);
    const loggedIn = Boolean(cookie && getYtmSapisid(cookie));
    const limit = Math.min(Math.max(opts.limit, 1), 30);

    interface YtmPanelVideoRenderer {
      videoId?: string;
      title?: { runs?: YTTextRun[] };
      longBylineText?: { runs?: YTTextRun[] };
      shortBylineText?: { runs?: YTTextRun[] };
      lengthText?: { runs?: YTTextRun[] };
      thumbnail?: { thumbnails?: Array<{ url?: string; width?: number }> };
    }

    interface YtmPanelContentItem {
      playlistPanelVideoRenderer?: YtmPanelVideoRenderer;
      playlistPanelVideoWrapperRenderer?: {
        primaryRenderer?: {
          playlistPanelVideoRenderer?: YtmPanelVideoRenderer;
        };
      };
    }

    interface YtmPanelBlock {
      contents?: YtmPanelContentItem[];
      continuations?: Array<{
        nextRadioContinuationData?: { continuation?: string };
        nextContinuationData?: { continuation?: string };
      }>;
    }

    const parsePanelBlock = (
      panel?: YtmPanelBlock,
    ): { items: SourceVariant[]; nextCursor?: string } => {
      if (!panel) return { items: [] };
      const items: SourceVariant[] = [];
      for (const entry of panel.contents ?? []) {
        const v =
          entry.playlistPanelVideoRenderer ??
          entry.playlistPanelVideoWrapperRenderer?.primaryRenderer
            ?.playlistPanelVideoRenderer;
        if (!v?.videoId) continue;
        const title = (v.title?.runs ?? [])
          .map((r) => r.text ?? '')
          .join('')
          .trim();
        if (!title) continue;
        const byline = (
          v.longBylineText?.runs ??
          v.shortBylineText?.runs ??
          []
        )
          .map((r) => r.text ?? '')
          .join('')
          .trim();
        const lenText = (v.lengthText?.runs ?? [])
          .map((r) => r.text ?? '')
          .join('')
          .trim();
        const parsedMeta = parseYtmMetaParts(byline);
        const durationMs =
          parsedMeta.durationMs ??
          (lenText ? parseDurationToMs(lenText) : undefined);

        items.push({
          provider: 'ytmusic',
          providerTrackId: v.videoId,
          title,
          artists: parsedMeta.artists,
          album: parsedMeta.album,
          coverUrl: resolveYtmThumbUrl(v.thumbnail?.thumbnails, v.videoId),
          durationMs,
          playbackKind: 'youtube',
          streamUrl: `/api/stream/ytmusic/${encodeURIComponent(v.videoId)}`,
          videoId: v.videoId,
          externalUrl: `https://music.youtube.com/watch?v=${v.videoId}`,
          qualityLabel: '完整音轨',
        });
      }
      const cont =
        panel.continuations?.[0]?.nextRadioContinuationData?.continuation?.trim() ||
        panel.continuations?.[0]?.nextContinuationData?.continuation?.trim();
      return { items, nextCursor: cont };
    };

    const fetchNextRadio = async (
      payload: Record<string, unknown>,
    ): Promise<{ items: SourceVariant[]; nextCursor?: string }> => {
      const res = await fetch(
        'https://music.youtube.com/youtubei/v1/next?prettyPrint=false',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            context: { client: YTM_CLIENT },
            isAudioOnly: true,
            ...payload,
          }),
          signal: ctx.signal,
        },
      );
      if (!res.ok) return { items: [] };
      const json = (await res.json()) as {
        contents?: {
          singleColumnMusicWatchNextResultsRenderer?: {
            tabbedRenderer?: {
              watchNextTabbedResultsRenderer?: {
                tabs?: Array<{
                  tabRenderer?: {
                    content?: {
                      musicQueueRenderer?: {
                        content?: { playlistPanelRenderer?: YtmPanelBlock };
                      };
                    };
                  };
                }>;
              };
            };
          };
        };
        continuationContents?: {
          playlistPanelContinuation?: YtmPanelBlock;
        };
      };

      const panel =
        json?.continuationContents?.playlistPanelContinuation ??
        json?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
          ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content
          ?.musicQueueRenderer?.content?.playlistPanelRenderer;
      return parsePanelBlock(panel);
    };

    // 1) Continue existing YT radio stream
    if (opts.cursor) {
      const contRes = await fetchNextRadio({ continuation: opts.cursor });
      if (contRes.items.length > 0) {
        return {
          items: contRes.items.slice(0, limit),
          nextCursor: contRes.nextCursor,
          reason: opts.style
            ? `风格 · ${opts.style}`
            : opts.seedTrack
              ? '相似电台'
              : loggedIn
                ? '个性漫游'
                : '电台漫游',
        };
      }
    }

    // 2) Style-based YT Radio: search tracks matching user's style, pick a fresh anchor, launch RDAMVM
    if (opts.style && ytMusicProvider.search) {
      const styleQuery = opts.style.trim();
      if (styleQuery) {
        try {
          const sr = await ytMusicProvider.search(styleQuery, 12, ctx);
          const list = Array.isArray(sr) ? sr : sr.items;
          const fresh = list.filter(
            (item) => !opts.excludeProviderIds?.has(item.providerTrackId),
          );
          const pool = fresh.length > 0 ? fresh : list;
          if (pool.length > 0) {
            const anchor = pool[Math.floor(Math.random() * Math.min(pool.length, 6))]!;
            const radio = await fetchNextRadio({
              videoId: anchor.providerTrackId,
              playlistId: `RDAMVM${anchor.providerTrackId}`,
            });
            const combined: SourceVariant[] = [];
            const seen = new Set<string>();
            for (const item of [...radio.items, ...pool]) {
              if (seen.has(item.providerTrackId)) continue;
              seen.add(item.providerTrackId);
              combined.push(item);
            }
            if (combined.length > 0) {
              return {
                items: combined.slice(0, limit),
                nextCursor: radio.nextCursor,
                reason: `风格 · ${styleQuery}`,
              };
            }
          }
        } catch (err) {
          if (ctx.signal?.aborted) throw err;
        }
      }
    }

    // 3) Seed-based YT Radio (RDAMVM<videoId>)
    let seedVideoId: string | undefined;
    if (opts.seedTrack) {
      if (
        opts.seedTrack.provider === 'ytmusic' &&
        opts.seedTrack.providerTrackId
      ) {
        seedVideoId = opts.seedTrack.providerTrackId;
      } else if (ytMusicProvider.search) {
        const q = `${opts.seedTrack.title} ${opts.seedTrack.artists[0] ?? ''}`.trim();
        if (q) {
          const sr = await ytMusicProvider.search(q, 3, ctx);
          const list = Array.isArray(sr) ? sr : sr.items;
          seedVideoId = list[0]?.videoId ?? list[0]?.providerTrackId;
        }
      }
      if (seedVideoId) {
        const radio = await fetchNextRadio({
          videoId: seedVideoId,
          playlistId: `RDAMVM${seedVideoId}`,
        });
        const filtered = radio.items.filter(
          (item) => item.providerTrackId !== seedVideoId,
        );
        if (filtered.length > 0) {
          return {
            items: filtered.slice(0, limit),
            nextCursor: radio.nextCursor,
            reason: '相似电台',
          };
        }
      }
    }

    // 4) Last-resort fallback (only if no style and no seed were supplied)
    return { items: [] };
  },

  async listUserPlaylists(
    ctx: ProviderRuntimeContext,
  ): Promise<CloudPlaylistSummary[]> {
    const cookie = getYtmCookie(ctx.config);
    if (!cookie || !getYtmSapisid(cookie)) return [];

    const res = await fetch(
      'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false',
      {
        method: 'POST',
        headers: buildYtmHeaders(cookie),
        body: JSON.stringify({
          context: { client: YTM_CLIENT },
          browseId: 'FEmusic_liked_playlists',
        }),
        signal: ctx.signal,
      },
    );
    if (!res.ok) return [];

    const json = (await res.json()) as {
      contents?: {
        singleColumnBrowseResultsRenderer?: {
          tabs?: Array<{
            tabRenderer?: {
              content?: {
                sectionListRenderer?: {
                  contents?: Array<{
                    gridRenderer?: {
                      items?: Array<{
                        musicTwoRowItemRenderer?: {
                          title?: { runs?: YTTextRun[] };
                          subtitle?: { runs?: YTTextRun[] };
                          navigationEndpoint?: {
                            browseEndpoint?: { browseId?: string };
                          };
                          thumbnailRenderer?: {
                            musicThumbnailRenderer?: {
                              thumbnail?: {
                                thumbnails?: Array<{
                                  url?: string;
                                  width?: number;
                                }>;
                              };
                            };
                          };
                        };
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

    const gridItems =
      json?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer
        ?.content?.sectionListRenderer?.contents?.find((s) => s.gridRenderer)
        ?.gridRenderer?.items ?? [];

    const playlists: CloudPlaylistSummary[] = [];
    for (const item of gridItems) {
      const two = item.musicTwoRowItemRenderer;
      const browseId = two?.navigationEndpoint?.browseEndpoint?.browseId?.trim();
      const title = (two?.title?.runs ?? [])
        .map((r) => r.text ?? '')
        .join('')
        .trim();
      if (!browseId || !title) continue;

      const subtitle = (two?.subtitle?.runs ?? [])
        .map((r) => r.text ?? '')
        .join('')
        .trim();
      const thumbs =
        two?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
        [];
      const rawThumb = thumbs[thumbs.length - 1]?.url;
      const coverUrl = rawThumb ? upgradeYtmThumbUrl(rawThumb) : undefined;
      const countMatch = subtitle.match(/(\d+)\s*(?:首|songs?|tracks?)/i);

      playlists.push({
        id: browseId,
        provider: 'ytmusic',
        title,
        ...(countMatch ? { trackCount: Number.parseInt(countMatch[1], 10) } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        ...(subtitle ? { subtitle } : {}),
        externalUrl: `https://music.youtube.com/playlist?list=${encodeURIComponent(
          browseId.replace(/^VL/, ''),
        )}`,
      });
    }

    return playlists;
  },

  async getUserPlaylistTracks(
    playlistId: string,
    ctx: ProviderRuntimeContext,
    opts?: { page?: number; limit?: number; cursor?: string },
  ): Promise<ProviderCloudPlaylistTracksResult> {
    const cookie = getYtmCookie(ctx.config);
    if (!cookie || !getYtmSapisid(cookie)) {
      return { items: [], hasMore: false };
    }

    const cursor = opts?.cursor?.trim();
    if ((opts?.page ?? 1) > 1 && !cursor) {
      return { items: [], hasMore: false };
    }

    const endpoint = cursor
      ? `https://music.youtube.com/youtubei/v1/browse?prettyPrint=false&ctoken=${encodeURIComponent(cursor)}&continuation=${encodeURIComponent(cursor)}`
      : 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false';

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildYtmHeaders(cookie),
      body: JSON.stringify(
        cursor
          ? { context: { client: YTM_CLIENT }, continuation: cursor }
          : { context: { client: YTM_CLIENT }, browseId: playlistId },
      ),
      signal: ctx.signal,
    });
    if (!res.ok) {
      throw new Error(`YouTube Music playlist HTTP ${res.status}`);
    }

    type YtmPlaylistShelfBlock = {
      contents?: YTShelfItem[];
      continuations?: Array<{
        nextContinuationData?: { continuation?: string };
      }>;
    };

    const json = (await res.json()) as {
      contents?: {
        twoColumnBrowseResultsRenderer?: {
          secondaryContents?: {
            sectionListRenderer?: {
              contents?: Array<{
                musicPlaylistShelfRenderer?: YtmPlaylistShelfBlock;
                musicShelfRenderer?: YtmPlaylistShelfBlock;
              }>;
            };
          };
        };
        singleColumnBrowseResultsRenderer?: {
          tabs?: Array<{
            tabRenderer?: {
              content?: {
                sectionListRenderer?: {
                  contents?: Array<{
                    musicPlaylistShelfRenderer?: YtmPlaylistShelfBlock;
                    musicShelfRenderer?: YtmPlaylistShelfBlock;
                  }>;
                };
              };
            };
          }>;
        };
      };
      continuationContents?: {
        musicPlaylistShelfContinuation?: YtmPlaylistShelfBlock;
        musicShelfContinuation?: YtmPlaylistShelfBlock;
      };
    };

    let shelf: YtmPlaylistShelfBlock | undefined;
    if (cursor) {
      shelf =
        json?.continuationContents?.musicPlaylistShelfContinuation ??
        json?.continuationContents?.musicShelfContinuation;
    } else {
      const twoCol =
        json?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents
          ?.sectionListRenderer?.contents ?? [];
      const singleCol =
        json?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]
          ?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];
      const sections = [...twoCol, ...singleCol];
      shelf =
        sections.find((s) => s.musicPlaylistShelfRenderer)
          ?.musicPlaylistShelfRenderer ??
        sections.find((s) => s.musicShelfRenderer)?.musicShelfRenderer;
    }

    const items = (shelf?.contents ?? [])
      .map(parseYtmShelfItem)
      .filter((x): x is SourceVariant => x !== null);
    const nextCursor =
      shelf?.continuations?.[0]?.nextContinuationData?.continuation?.trim();

    return {
      items,
      hasMore: Boolean(nextCursor),
      ...(nextCursor ? { nextCursor } : {}),
    };
  },

  async getLyrics(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    const videoId = variant?.videoId || variant?.providerTrackId;
    if (!videoId) return [];

    const headers = buildYtmHeaders(getYtmCookie(ctx.config));
    const nextRes = await fetch(
      'https://music.youtube.com/youtubei/v1/next?prettyPrint=false',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          context: { client: YTM_CLIENT },
          videoId,
        }),
        signal: ctx.signal,
      },
    );
    if (!nextRes.ok) return [];

    const nextJson = (await nextRes.json()) as {
      contents?: {
        singleColumnMusicWatchNextResultsRenderer?: {
          tabbedRenderer?: {
            watchNextTabbedResultsRenderer?: {
              tabs?: Array<{
                tabRenderer?: {
                  endpoint?: { browseEndpoint?: { browseId?: string } };
                };
              }>;
            };
          };
        };
      };
    };

    const tabs =
      nextJson?.contents?.singleColumnMusicWatchNextResultsRenderer
        ?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs ?? [];
    const lyricBrowseId = tabs.find((t) =>
      t.tabRenderer?.endpoint?.browseEndpoint?.browseId?.startsWith('MPLYt'),
    )?.tabRenderer?.endpoint?.browseEndpoint?.browseId;

    if (!lyricBrowseId) return [];

    const browseRes = await fetch(
      'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          context: { client: YTM_CLIENT },
          browseId: lyricBrowseId,
        }),
        signal: ctx.signal,
      },
    );
    if (!browseRes.ok) return [];

    const browseJson = (await browseRes.json()) as {
      contents?: {
        sectionListRenderer?: {
          contents?: Array<{
            musicDescriptionShelfRenderer?: {
              description?: { runs?: YTTextRun[] };
            };
          }>;
        };
      };
    };

    const rawText = (
      browseJson?.contents?.sectionListRenderer?.contents?.[0]
        ?.musicDescriptionShelfRenderer?.description?.runs ?? []
    )
      .map((r) => r.text ?? '')
      .join('')
      .trim();

    if (!rawText) return [];
    const merged = mergeLyricLayers(rawText);
    if (merged.lines.length === 0) return [];

    return [
      {
        id: `ytmusic_${videoId}`,
        provider: 'ytmusic',
        providerLabel: 'YouTube Music',
        sourceTrackId: videoId,
        synced: false,
        offsetMs: 0,
        hasTranslation: false,
        hasRomaji: false,
        lines: merged.lines,
        rawOriginal: rawText,
      },
    ];
  },

  async healthCheck(ctx) {
    const res = await fetch('https://music.youtube.com/', {
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
      signal: ctx.signal,
    });
    const acc = await this.verifyAccount?.(ctx);
    return {
      ok: res.ok,
      message: acc?.loggedIn
        ? `YouTube Music 已登录 (${acc.displayName})`
        : res.ok
          ? 'YouTube Music 直连音频接口正常'
          : `HTTP ${res.status}`,
    };
  },
};
