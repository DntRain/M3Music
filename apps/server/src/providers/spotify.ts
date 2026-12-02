import type { SourceVariant } from '@m3/shared';
import type {
  MusicProvider,
  ProviderRuntimeContext,
  ProviderSearchOptions,
  ProviderSearchPageResult,
} from './base.js';

interface SpotifyTokenCache {
  token: string;
  expiresAt: number;
}

const tokenMap = new Map<string, SpotifyTokenCache>();

async function getSpotifyToken(
  clientId: string,
  clientSecret: string,
  signal?: AbortSignal,
): Promise<string> {
  const key = `${clientId}:${clientSecret}`;
  const cached = tokenMap.get(key);
  if (cached && cached.expiresAt > Date.now() + 10_000) {
    return cached.token;
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal,
  });

  if (!res.ok) {
    throw new Error(`Spotify auth HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error('Spotify token missing');
  }

  tokenMap.set(key, {
    token: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  });
  return json.access_token;
}

function getSpotifyCreds(config: Record<string, unknown>) {
  const clientId =
    typeof config.clientId === 'string' ? config.clientId.trim() : '';
  const clientSecret =
    typeof config.clientSecret === 'string' ? config.clientSecret.trim() : '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

interface SpotifyTrackItem {
  id?: string;
  name?: string;
  duration_ms?: number;
  popularity?: number;
  explicit?: boolean;
  external_ids?: { isrc?: string };
  external_urls?: { spotify?: string };
  artists?: Array<{ name?: string }>;
  album?: {
    name?: string;
    release_date?: string;
    images?: Array<{ url?: string }>;
  };
}

export const spotifyProvider: MusicProvider = {
  manifest: {
    id: 'spotify',
    name: 'Spotify',
    shortName: 'Spotify',
    category: 'global',
    capabilities: ['search', 'metadata'],
    requiresConfig: true,
    defaultEnabled: false,
    accentColor: '#1db954',
    description:
      '接入 Spotify Developer API，补全 ISRC 编码、热度指数、专辑发行信息与 Spotify 原App跳转。',
    configSchema: [
      {
        key: 'clientId',
        label: 'Client ID',
        type: 'text',
        placeholder: 'Spotify App Client ID',
      },
      {
        key: 'clientSecret',
        label: 'Client Secret',
        type: 'password',
        placeholder: 'Spotify App Client Secret',
      },
    ],
  },

  isConfigured(config) {
    return getSpotifyCreds(config) !== null;
  },

  async search(
    query,
    limit,
    ctx,
    opts?: ProviderSearchOptions,
  ): Promise<ProviderSearchPageResult> {
    const creds = getSpotifyCreds(ctx.config);
    if (!creds) return { items: [], hasMore: false };

    const token = await getSpotifyToken(
      creds.clientId,
      creds.clientSecret,
      ctx.signal,
    );
    const page = Math.max(1, opts?.page ?? 1);
    const pageSize = Math.min(limit, 50);
    const offset = (page - 1) * pageSize;
    const url = `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctx.signal,
    });
    if (!res.ok) throw new Error(`Spotify search HTTP ${res.status}`);

    const json = (await res.json()) as {
      tracks?: { items?: SpotifyTrackItem[]; next?: string | null };
    };
    const items = (json.tracks?.items ?? [])
      .filter((t) => t.id && t.name)
      .map((t): SourceVariant => ({
        provider: 'spotify',
        providerTrackId: t.id!,
        title: t.name!,
        artists:
          t.artists?.map((a) => a.name ?? '').filter(Boolean) ?? ['Spotify'],
        album: t.album?.name || undefined,
        coverUrl: t.album?.images?.[0]?.url || undefined,
        durationMs: t.duration_ms || undefined,
        playbackKind: 'external',
        externalUrl:
          t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
        qualityLabel: 'Spotify 目录',
        isrc: t.external_ids?.isrc || undefined,
        popularity: t.popularity,
        releaseDate: t.album?.release_date || undefined,
        explicit: t.explicit,
      }));

    return {
      items,
      hasMore: Boolean(json.tracks?.next),
    };
  },

  async healthCheck(ctx: ProviderRuntimeContext) {
    const creds = getSpotifyCreds(ctx.config);
    if (!creds) {
      return { ok: false, message: '需填入 Client ID 与 Client Secret' };
    }
    await getSpotifyToken(creds.clientId, creds.clientSecret, ctx.signal);
    return { ok: true, message: 'Spotify Client Credentials 鉴权成功' };
  },
};
