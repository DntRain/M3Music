import {
  mergeLyricLayers,
  normalizeTrackText,
  type CanonicalTrack,
  type LyricBundle,
  type SourceVariant,
} from '@m3/shared';
import type { MusicProvider, ProviderRuntimeContext } from './base.js';

interface LrclibRecord {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string;
  syncedLyrics?: string;
}

export const lrclibProvider: MusicProvider = {
  manifest: {
    id: 'lrclib',
    name: 'LRCLIB',
    shortName: 'LRCLIB',
    category: 'info',
    capabilities: ['lyrics'],
    requiresConfig: false,
    defaultEnabled: true,
    accentColor: '#06b6d4',
    description:
      '开源高精度时间轴歌词库，覆盖大量欧美、日韩与华语歌曲的逐行同步 LRC 歌词。',
    configSchema: [],
  },

  isConfigured() {
    return true;
  },

  async getLyrics(
    track: CanonicalTrack,
    _variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]> {
    const artist = track.artists[0] ?? '';
    const q = `${track.title} ${artist}`.trim();
    if (!q) return [];

    const url = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AokoMusic/0.2.0 (https://github.com/DntRain/M3Music)' },
      signal: ctx.signal,
    });
    if (!res.ok) return [];

    const items = (await res.json()) as LrclibRecord[];
    if (!Array.isArray(items) || items.length === 0) return [];

    const normTitle = normalizeTrackText(track.title);
    const normArtist = normalizeTrackText(artist);

    const scored = items
      .filter((r) => Boolean(r.syncedLyrics || r.plainLyrics))
      .map((r) => {
        let score = r.syncedLyrics ? 50 : 10;
        const t = normalizeTrackText(r.trackName ?? '');
        const a = normalizeTrackText(r.artistName ?? '');
        if (t === normTitle) score += 30;
        else if (t.includes(normTitle) || normTitle.includes(t)) score += 15;

        if (normArtist && (a.includes(normArtist) || normArtist.includes(a))) {
          score += 20;
        }
        if (track.durationMs && r.duration) {
          const deltaSec = Math.abs(track.durationMs / 1000 - r.duration);
          if (deltaSec <= 3) score += 15;
          else if (deltaSec > 25) score -= 25;
        }
        return { record: r, score };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0]?.record;
    if (!best) return [];

    const raw = best.syncedLyrics || best.plainLyrics;
    if (!raw) return [];

    const merged = mergeLyricLayers(raw);
    if (merged.lines.length === 0) return [];

    return [
      {
        id: `lrclib_${best.id}`,
        provider: 'lrclib',
        providerLabel: merged.synced ? 'LRCLIB · 同步' : 'LRCLIB · 文本',
        sourceTrackId: String(best.id),
        synced: merged.synced,
        offsetMs: merged.offsetMs,
        hasTranslation: false,
        hasRomaji: false,
        lines: merged.lines,
        rawOriginal: raw,
      },
    ];
  },

  async healthCheck(ctx) {
    const res = await fetch('https://lrclib.net/api/search?q=queen', {
      signal: ctx.signal,
    });
    return {
      ok: res.ok,
      message: res.ok ? 'LRCLIB 歌词库正常' : `HTTP ${res.status}`,
    };
  },
};
