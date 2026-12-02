import type { CanonicalTrack, SourceVariant } from '@m3/shared';
import type {
  MusicProvider,
  ProviderMetadataResult,
  ProviderRuntimeContext,
} from './base.js';

function getApiKey(config: Record<string, unknown>): string | null {
  const k = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  return k || null;
}

export const lastfmProvider: MusicProvider = {
  manifest: {
    id: 'lastfm',
    name: 'Last.fm',
    shortName: 'Last.fm',
    category: 'info',
    capabilities: ['metadata'],
    requiresConfig: true,
    defaultEnabled: false,
    accentColor: '#dc2626',
    description:
      '补全歌曲 Wiki 百科背景故事、全球听众数、总播放热度与 Last.fm 社区流派标签。',
    configSchema: [
      {
        key: 'apiKey',
        label: 'API Key',
        type: 'password',
        placeholder: 'Last.fm API Key',
      },
    ],
  },

  isConfigured(config) {
    return getApiKey(config) !== null;
  },

  async getMetadata(
    track: CanonicalTrack,
    _variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<ProviderMetadataResult | null> {
    const apiKey = getApiKey(ctx.config);
    if (!apiKey) return null;

    const artist = track.artists[0] ?? '';
    if (!artist || !track.title) return null;

    const url = `https://ws.audioscrobbler.com/2.0/?method=track.getInfo&api_key=${encodeURIComponent(apiKey)}&artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(track.title)}&autocorrect=1&format=json`;
    const res = await fetch(url, { signal: ctx.signal });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      track?: {
        listeners?: string;
        playcount?: string;
        toptags?: { tag?: Array<{ name?: string }> };
        wiki?: { summary?: string };
      };
    };

    const info = json.track;
    if (!info) return null;

    const cleanSummary = info.wiki?.summary
      ?.replace(/<a [^>]*>.*?<\/a>/gi, '')
      .trim();

    return {
      listeners: info.listeners ? Number.parseInt(info.listeners, 10) : undefined,
      playcount: info.playcount ? Number.parseInt(info.playcount, 10) : undefined,
      tags: (info.toptags?.tag ?? [])
        .map((t) => t.name?.trim() ?? '')
        .filter(Boolean)
        .slice(0, 8),
      wikiSummary: cleanSummary || undefined,
    };
  },

  async healthCheck(ctx) {
    const apiKey = getApiKey(ctx.config);
    if (!apiKey) return { ok: false, message: '需配置 Last.fm API Key' };

    const res = await fetch(
      `https://ws.audioscrobbler.com/2.0/?method=track.getInfo&api_key=${encodeURIComponent(apiKey)}&artist=Queen&track=Bohemian+Rhapsody&format=json`,
      { signal: ctx.signal },
    );
    const json = (await res.json()) as { error?: number; message?: string };
    if (!res.ok || json.error) {
      return { ok: false, message: json.message || `HTTP ${res.status}` };
    }
    return { ok: true, message: 'Last.fm API 正常' };
  },
};
