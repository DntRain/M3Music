import type {
  CanonicalTrack,
  SourceVariant,
  TrackCredit,
} from '@m3/shared';
import type {
  MusicProvider,
  ProviderMetadataResult,
  ProviderRuntimeContext,
} from './base.js';

const MB_USER_AGENT = 'M3MusicHub/0.1.0 (https://github.com/local/m3-music-hub)';

let mbQueueTail: Promise<void> = Promise.resolve();
let mbLastRequestAt = 0;

async function mbFetchJson<T>(
  url: string,
  signal?: AbortSignal,
): Promise<T | null> {
  const run = async (): Promise<T | null> => {
    const elapsed = Date.now() - mbLastRequestAt;
    if (elapsed < 1150) {
      await new Promise((r) => setTimeout(r, 1150 - elapsed));
    }
    mbLastRequestAt = Date.now();
    const res = await fetch(url, {
      headers: {
        'User-Agent': MB_USER_AGENT,
        Accept: 'application/json',
      },
      signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  };

  const task = mbQueueTail.then(run, run);
  mbQueueTail = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

interface MBRecordingSearchResponse {
  recordings?: Array<{
    id?: string;
    title?: string;
    score?: number;
    isrcs?: string[];
  }>;
}

interface MBRelation {
  type?: string;
  artist?: { name?: string };
  work?: {
    relations?: Array<{ type?: string; artist?: { name?: string } }>;
  };
}

interface MBRecordingDetail {
  id?: string;
  title?: string;
  'first-release-date'?: string;
  isrcs?: string[];
  tags?: Array<{ name?: string; count?: number }>;
  relations?: MBRelation[];
}

export const musicBrainzProvider: MusicProvider = {
  manifest: {
    id: 'musicbrainz',
    name: 'MusicBrainz',
    shortName: 'MB',
    category: 'info',
    capabilities: ['metadata'],
    requiresConfig: false,
    defaultEnabled: true,
    accentColor: '#f59e0b',
    description:
      '开源音乐百科数据库，自动补全 ISRC 国际标准录音码、作词/作曲/编曲/制作人等创作人员表与社区标签。',
    configSchema: [],
  },

  isConfigured() {
    return true;
  },

  async getMetadata(
    track: CanonicalTrack,
    _variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<ProviderMetadataResult | null> {
    const cacheKey = `mb:rec:${track.isrc ?? track.canonicalId}`;
    const cached = ctx.db.getCache<ProviderMetadataResult>(cacheKey);
    if (cached) return cached;

    const queryParts: string[] = [];
    if (track.isrc) {
      queryParts.push(`isrc:${track.isrc}`);
    } else {
      queryParts.push(`recording:"${track.title.replace(/"/g, '')}"`);
      if (track.artists[0]) {
        queryParts.push(`artist:"${track.artists[0].replace(/"/g, '')}"`);
      }
    }

    const searchUrl = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(queryParts.join(' AND '))}&fmt=json&limit=3`;
    const searchData = await mbFetchJson<MBRecordingSearchResponse>(
      searchUrl,
      ctx.signal,
    );
    const mbid = searchData?.recordings?.[0]?.id;
    if (!mbid) return null;

    const detailUrl = `https://musicbrainz.org/ws/2/recording/${mbid}?inc=artists+releases+isrcs+tags+artist-rels+work-rels&fmt=json`;
    const detail = await mbFetchJson<MBRecordingDetail>(detailUrl, ctx.signal);
    if (!detail) return null;

    const credits: TrackCredit[] = [];
    const seenCredit = new Set<string>();
    const addCredit = (role?: string, name?: string) => {
      if (!role || !name) return;
      const key = `${role.toLowerCase()}::${name.toLowerCase()}`;
      if (seenCredit.has(key)) return;
      seenCredit.add(key);
      credits.push({ role, name, provider: 'musicbrainz' });
    };

    for (const rel of detail.relations ?? []) {
      if (rel.artist?.name) {
        addCredit(rel.type || 'Artist', rel.artist.name);
      }
      if (rel.work?.relations) {
        for (const wrel of rel.work.relations) {
          if (wrel.artist?.name) {
            addCredit(wrel.type || 'Writer', wrel.artist.name);
          }
        }
      }
    }

    const tags = (detail.tags ?? [])
      .filter((t) => t.name)
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .slice(0, 8)
      .map((t) => t.name!);

    const result: ProviderMetadataResult = {
      isrc: detail.isrcs?.[0] || searchData?.recordings?.[0]?.isrcs?.[0],
      releaseDate: detail['first-release-date'] || undefined,
      tags: tags.length > 0 ? tags : undefined,
      credits: credits.length > 0 ? credits : undefined,
    };

    ctx.db.setCache(cacheKey, result, 24 * 60 * 60 * 1000);
    return result;
  },

  async healthCheck(ctx) {
    const res = await mbFetchJson<MBRecordingSearchResponse>(
      'https://musicbrainz.org/ws/2/recording?query=queen&fmt=json&limit=1',
      ctx.signal,
    );
    return {
      ok: Boolean(res),
      message: res ? 'MusicBrainz API 正常 (已启用 1req/s 限流保护)' : '请求失败',
    };
  },
};
