import crypto from 'node:crypto';
import {
  mergeLyricLayers,
  type CanonicalTrack,
  type LyricBundle,
  type SourceVariant,
} from '@m3/shared';
import type {
  MusicProvider,
  ProviderRadioFeedResult,
  ProviderRadioOptions,
  ProviderRuntimeContext,
  ProviderSearchOptions,
  ProviderSearchPageResult,
} from './base.js';

export interface SubsonicConfig {
  serverUrl: string;
  username: string;
  password: string;
}

export function parseSubsonicConfig(
  raw: Record<string, unknown>,
): SubsonicConfig | null {
  const serverUrl =
    typeof raw.serverUrl === 'string' ? raw.serverUrl.trim().replace(/\/+$/, '') : '';
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (!serverUrl || !username || !password) return null;
  return { serverUrl, username, password };
}

export function buildSubsonicUrl(
  cfg: SubsonicConfig,
  endpoint: string,
  extra: Record<string, string | number> = {},
): string {
  const salt = crypto.randomBytes(6).toString('hex');
  const token = crypto
    .createHash('md5')
    .update(cfg.password + salt)
    .digest('hex');

  const url = new URL(`${cfg.serverUrl}/rest/${endpoint}`);
  url.searchParams.set('u', cfg.username);
  url.searchParams.set('t', token);
  url.searchParams.set('s', salt);
  url.searchParams.set('v', '1.16.1');
  url.searchParams.set('c', 'm3');
  url.searchParams.set('f', 'json');
  for (const [k, v] of Object.entries(extra)) {
    url.searchParams.set(k, String(v));
  }
  return url.toString();
}

interface SubsonicSong {
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverArt?: string;
  suffix?: string;
  bitRate?: number;
}

export const subsonicProvider: MusicProvider = {
  manifest: {
    id: 'subsonic',
    name: 'Navidrome / Subsonic',
    shortName: 'Subsonic',
    category: 'local',
    capabilities: ['search', 'stream', 'lyrics', 'library'],
    requiresConfig: true,
    defaultEnabled: false,
    accentColor: '#3b82f6',
    description:
      '连接自托管 Navidrome / Subsonic / Jellyfin(OpenSubsonic) 音乐服务器，直出无损音频与内嵌歌词。',
    configSchema: [
      {
        key: 'serverUrl',
        label: '服务器地址',
        type: 'text',
        placeholder: 'http://127.0.0.1:4533',
      },
      {
        key: 'username',
        label: '用户名',
        type: 'text',
        placeholder: 'admin',
      },
      {
        key: 'password',
        label: '密码',
        type: 'password',
        placeholder: '••••••••',
      },
    ],
  },

  isConfigured(config) {
    return parseSubsonicConfig(config) !== null;
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const cfg = parseSubsonicConfig(ctx.config);
    if (!cfg) return { items: [], hasMore: false };

    const page = Math.max(1, opts?.page ?? 1);
    const url = buildSubsonicUrl(cfg, 'search3.view', {
      query,
      songCount: limit,
      songOffset: (page - 1) * limit,
      artistCount: 0,
      albumCount: 0,
    });
    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) throw new Error(`Subsonic HTTP ${res.status}`);

    const json = (await res.json()) as {
      'subsonic-response'?: {
        status?: string;
        error?: { message?: string };
        searchResult3?: { song?: SubsonicSong[] };
      };
    };

    const body = json['subsonic-response'];
    if (body?.status === 'failed') {
      throw new Error(body.error?.message || 'Subsonic API error');
    }

    const songs = body?.searchResult3?.song ?? [];
    const items = songs
      .filter((s) => s.id && s.title)
      .map((s): SourceVariant => ({
        provider: 'subsonic',
        providerTrackId: s.id!,
        title: s.title!,
        artists: s.artist ? [s.artist] : ['Subsonic'],
        album: s.album || undefined,
        coverUrl: s.coverArt
          ? `/api/subsonic/cover/${encodeURIComponent(s.coverArt)}`
          : undefined,
        durationMs:
          typeof s.duration === 'number' ? s.duration * 1000 : undefined,
        playbackKind: 'direct',
        streamUrl: `/api/subsonic/stream/${encodeURIComponent(s.id!)}`,
        qualityLabel: [
          s.suffix?.toUpperCase(),
          s.bitRate ? `${s.bitRate}kbps` : undefined,
        ]
          .filter(Boolean)
          .join(' ') || 'Subsonic 直连',
      }));

    return {
      items,
      hasMore: songs.length >= limit,
    };
  },

  async getRadioFeed(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult> {
    const cfg = parseSubsonicConfig(ctx.config);
    if (!cfg) return { items: [] };

    const limit = Math.min(Math.max(opts.limit, 1), 30);
    const mapSubsonicSong = (s: SubsonicSong): SourceVariant => ({
      provider: 'subsonic',
      providerTrackId: s.id!,
      title: s.title!,
      artists: s.artist ? [s.artist] : ['Subsonic'],
      album: s.album || undefined,
      coverUrl: s.coverArt
        ? `/api/subsonic/cover/${encodeURIComponent(s.coverArt)}`
        : undefined,
      durationMs:
        typeof s.duration === 'number' ? s.duration * 1000 : undefined,
      playbackKind: 'direct',
      streamUrl: `/api/subsonic/stream/${encodeURIComponent(s.id!)}`,
      qualityLabel:
        [s.suffix?.toUpperCase(), s.bitRate ? `${s.bitRate}kbps` : undefined]
          .filter(Boolean)
          .join(' ') || 'Subsonic 直连',
    });

    // 1) Style-based Subsonic genre / search
    if (opts.style?.trim()) {
      try {
        const url = buildSubsonicUrl(cfg, 'getRandomSongs.view', {
          size: Math.max(limit, 20),
          genre: opts.style.trim(),
        });
        const res = await fetch(url, { signal: ctx.signal });
        if (res.ok) {
          const json = (await res.json()) as {
            'subsonic-response'?: {
              randomSongs?: { song?: SubsonicSong[] };
            };
          };
          const items = (json['subsonic-response']?.randomSongs?.song ?? [])
            .filter((s) => s.id && s.title)
            .map(mapSubsonicSong);
          if (items.length > 0) {
            return {
              items: items.slice(0, limit),
              reason: `风格 · ${opts.style.trim()}`,
            };
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    // 2) Native OpenSubsonic getSimilarSongs2 when seeded with a subsonic track
    if (
      opts.seedTrack?.provider === 'subsonic' &&
      opts.seedTrack.providerTrackId
    ) {
      try {
        const url = buildSubsonicUrl(cfg, 'getSimilarSongs2.view', {
          id: opts.seedTrack.providerTrackId,
          count: limit,
        });
        const res = await fetch(url, { signal: ctx.signal });
        if (res.ok) {
          const json = (await res.json()) as {
            'subsonic-response'?: {
              similarSongs2?: { song?: SubsonicSong[] };
            };
          };
          const items = (
            json['subsonic-response']?.similarSongs2?.song ?? []
          )
            .filter((s) => s.id && s.title)
            .map(mapSubsonicSong);
          if (items.length > 0) {
            return {
              items: items.slice(0, limit),
              reason: 'Subsonic 相似电台',
            };
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
      }
    }

    // 2) Native OpenSubsonic getRandomSongs.view
    const url = buildSubsonicUrl(cfg, 'getRandomSongs.view', {
      size: Math.max(limit, 20),
    });
    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) return { items: [] };
    const json = (await res.json()) as {
      'subsonic-response'?: {
        randomSongs?: { song?: SubsonicSong[] };
      };
    };
    const items = (json['subsonic-response']?.randomSongs?.song ?? [])
      .filter((s) => s.id && s.title)
      .map(mapSubsonicSong);

    return {
      items: items.slice(0, limit),
      reason: 'Subsonic 随机漫游',
    };
  },

  async getLyrics(
    _track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    const cfg = parseSubsonicConfig(ctx.config);
    if (!cfg || !variant) return [];

    const url = buildSubsonicUrl(cfg, 'getLyricsBySongId.view', {
      id: variant.providerTrackId,
    });
    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      'subsonic-response'?: {
        lyricsList?: {
          structuredLyrics?: Array<{
            synced?: boolean;
            lang?: string;
            line?: Array<{ start?: number; value?: string }>;
          }>;
        };
      };
    };

    const structured =
      json['subsonic-response']?.lyricsList?.structuredLyrics?.[0];
    if (!structured?.line || structured.line.length === 0) {
      return [];
    }

    const lines = structured.line
      .filter((l) => l.value?.trim())
      .map((l) => ({
        timeMs: structured.synced ? l.start : undefined,
        text: l.value!.trim(),
      }));

    if (lines.length === 0) return [];
    const merged = mergeLyricLayers(
      lines
        .map((l) =>
          l.timeMs !== undefined
            ? `[${String(Math.floor(l.timeMs / 60000)).padStart(2, '0')}:${String(Math.floor((l.timeMs % 60000) / 1000)).padStart(2, '0')}.${String(Math.floor((l.timeMs % 1000) / 10)).padStart(2, '0')}]${l.text}`
            : l.text,
        )
        .join('\n'),
    );

    return [
      {
        id: `subsonic_${variant.providerTrackId}`,
        provider: 'subsonic',
        providerLabel: 'Navidrome / Subsonic',
        sourceTrackId: variant.providerTrackId,
        synced: merged.synced,
        offsetMs: 0,
        hasTranslation: false,
        hasRomaji: false,
        language: structured.lang,
        lines: merged.lines,
      },
    ];
  },

  async healthCheck(ctx) {
    const cfg = parseSubsonicConfig(ctx.config);
    if (!cfg) {
      return { ok: false, message: '尚未填写服务器地址与账号密码' };
    }
    const url = buildSubsonicUrl(cfg, 'ping.view');
    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) {
      return { ok: false, message: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      'subsonic-response'?: {
        status?: string;
        serverVersion?: string;
        error?: { message?: string };
      };
    };
    const body = json['subsonic-response'];
    if (body?.status === 'ok') {
      return {
        ok: true,
        message: `连接成功 (${body.serverVersion ?? 'OpenSubsonic'})`,
      };
    }
    return {
      ok: false,
      message: body?.error?.message || '认证失败',
    };
  },
};
