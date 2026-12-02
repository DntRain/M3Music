import {
  buildCanonicalTrack,
  tracksMatch,
  type CanonicalTrack,
  type LyricBundle,
  type ProviderId,
  type SourceVariant,
  type TrackComment,
  type TrackCredit,
  type TrackDossier,
} from '@m3/shared';
import { normalizeSearchPageResult } from '../providers/base.js';
import type { ProviderRegistry } from '../providers/registry.js';
import type { M3Database } from '../storage/db.js';

const CROSS_LOOKUP_PROVIDERS: ProviderId[] = [
  'qqmusic',
  'ytmusic',
  'apple',
  'netease',
  'deezer',
  'local',
  'subsonic',
  'spotify',
];

const LYRIC_PROVIDER_PRIORITY: ProviderId[] = [
  'netease',
  'qqmusic',
  'lrclib',
  'local',
  'subsonic',
  'ytmusic',
];

function scoreLyricBundle(bundle: LyricBundle): number {
  let score = 0;
  if (bundle.synced) score += 200;
  if (bundle.hasTranslation) score += 50;
  if (bundle.hasRomaji) score += 25;
  const idx = LYRIC_PROVIDER_PRIORITY.indexOf(bundle.provider);
  if (idx >= 0) score += (LYRIC_PROVIDER_PRIORITY.length - idx) * 5;
  score += Math.min(bundle.lines.length, 60) * 0.1;
  return score;
}

export async function buildTrackDossier(
  registry: ProviderRegistry,
  db: M3Database,
  inputTrack: CanonicalTrack,
  options: {
    refresh?: boolean;
    timeoutMs?: number;
    enrichMode?: 'all' | 'source-only';
  } = {},
): Promise<TrackDossier> {
  const enrichMode = options.enrichMode ?? 'all';
  const cacheKey = `dossier:${inputTrack.canonicalId}:${enrichMode}`;
  if (!options.refresh) {
    const cached = db.getCache<TrackDossier>(cacheKey);
    if (cached) return cached;
  }

  const timeoutMs = options.timeoutMs ?? 7000;
  const providerStatus: TrackDossier['providerStatus'] = {};
  const recordContrib = (
    id: ProviderId,
    ok: boolean,
    ms: number,
    contrib?: string,
    error?: string,
  ) => {
    const prev = providerStatus[id] ?? { ok: true, contributed: [] };
    const contributed = new Set(prev.contributed ?? []);
    if (contrib) contributed.add(contrib);
    providerStatus[id] = {
      ok: ok && prev.ok,
      ms: Math.max(prev.ms ?? 0, ms),
      error: error ?? prev.error,
      contributed: Array.from(contributed),
    };
  };

  // Stage 1: Cross-platform source discovery (skipped in source-only mode)
  const existingProviders = new Set(inputTrack.sources.map((s) => s.provider));
  const lookupQuery = `${inputTrack.title} ${inputTrack.artists[0] ?? ''}`.trim();
  const discoveredVariants: SourceVariant[] = [...inputTrack.sources];

  if (enrichMode === 'all') {
    await Promise.all(
      CROSS_LOOKUP_PROVIDERS.filter((id) => !existingProviders.has(id)).map(
        async (id) => {
          const provider = registry.getProvider(id);
          if (!provider?.search) return;
          const state = registry.getResolvedState(provider);
          if (!state.enabled || !state.configured) return;

          const t0 = Date.now();
          try {
            const rawCandidates = await provider.search(lookupQuery, 4, {
              config: state.config,
              db,
              signal: AbortSignal.timeout(timeoutMs),
            });
            const candidates = normalizeSearchPageResult(rawCandidates, 4).items;
            const match = candidates.find((c) => tracksMatch(inputTrack, c));
            if (match) {
              discoveredVariants.push(match);
              recordContrib(id, true, Date.now() - t0, '音源匹配');
            }
          } catch (err) {
            recordContrib(
              id,
              false,
              Date.now() - t0,
              undefined,
              err instanceof Error ? err.message : String(err),
            );
          }
        },
      ),
    );
  }

  const rebuilt = buildCanonicalTrack(discoveredVariants);
  const enrichedTrack: CanonicalTrack = {
    ...rebuilt,
    canonicalId: inputTrack.canonicalId || rebuilt.canonicalId,
  };

  const variantByProvider = new Map<ProviderId, SourceVariant>();
  for (const s of enrichedTrack.sources) {
    if (!variantByProvider.has(s.provider)) {
      variantByProvider.set(s.provider, s);
    }
  }

  // Stage 2: Concurrently fetch Lyrics, Metadata, and Comments across all providers
  const lyrics: LyricBundle[] = [];
  const comments: TrackComment[] = [];

  let isrc = enrichedTrack.isrc;
  let bpm: number | undefined;
  let musicalKey: string | undefined;
  let replayGainDb: number | undefined;
  let releaseDate: string | undefined;
  let recordLabel: string | undefined;
  let language: string | undefined;
  let explicit: boolean | undefined;
  let listeners: number | undefined;
  let playcount: number | undefined;
  let intro: string | undefined;
  let wikiSummary: string | undefined;

  const genresSet = new Set<string>();
  const tagsSet = new Set<string>();
  const credits: TrackCredit[] = [];
  const creditSeen = new Set<string>();

  for (const s of enrichedTrack.sources) {
    if (s.releaseDate && !releaseDate) releaseDate = s.releaseDate;
    if (s.explicit !== undefined && explicit === undefined) {
      explicit = s.explicit;
    }
    for (const g of s.genres ?? []) {
      if (g.trim()) genresSet.add(g.trim());
    }
  }

  const enabledProviders = registry.getAllProviders().filter((p) => {
    const state = registry.getResolvedState(p);
    return state.enabled && state.configured;
  });

  await Promise.all(
    enabledProviders.map(async (provider) => {
      const id = provider.manifest.id;
      const state = registry.getResolvedState(provider);
      const variant = variantByProvider.get(id);

      // Lyrics (skip platform-specific calls if provider requires a matched variant and lacks one)
      if (provider.getLyrics) {
        const needsVariant = enrichMode === 'source-only' ? true : id !== 'lrclib';
        if (!needsVariant || variant) {
          const t0 = Date.now();
          try {
            const bundles = await provider.getLyrics(enrichedTrack, variant, {
              config: state.config,
              db,
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (bundles.length > 0) {
              lyrics.push(...bundles);
              recordContrib(id, true, Date.now() - t0, '歌词');
            }
          } catch (err) {
            recordContrib(
              id,
              false,
              Date.now() - t0,
              undefined,
              err instanceof Error ? err.message : String(err),
            );
          }
        }
      }

      // Metadata
      if (provider.getMetadata) {
        const needsVariant =
          enrichMode === 'source-only'
            ? true
            : id === 'qqmusic' || id === 'deezer' || id === 'apple';
        if (!needsVariant || variant) {
          const t0 = Date.now();
          try {
            const meta = await provider.getMetadata(enrichedTrack, variant, {
              config: state.config,
              db,
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (meta) {
              if (meta.isrc && !isrc) isrc = meta.isrc;
              if (meta.bpm !== undefined && bpm === undefined) bpm = meta.bpm;
              if (meta.musicalKey && !musicalKey) musicalKey = meta.musicalKey;
              if (meta.replayGainDb !== undefined && replayGainDb === undefined) {
                replayGainDb = meta.replayGainDb;
              }
              if (meta.releaseDate && !releaseDate) releaseDate = meta.releaseDate;
              if (meta.recordLabel && !recordLabel) recordLabel = meta.recordLabel;
              if (meta.language && !language) language = meta.language;
              if (meta.explicit !== undefined && explicit === undefined) {
                explicit = meta.explicit;
              }
              if (meta.listeners !== undefined && listeners === undefined) {
                listeners = meta.listeners;
              }
              if (meta.playcount !== undefined && playcount === undefined) {
                playcount = meta.playcount;
              }
              if (meta.intro && !intro) intro = meta.intro;
              if (meta.wikiSummary && !wikiSummary) wikiSummary = meta.wikiSummary;

              for (const g of meta.genres ?? []) {
                if (g.trim()) genresSet.add(g.trim());
              }
              for (const t of meta.tags ?? []) {
                if (t.trim()) tagsSet.add(t.trim());
              }
              for (const c of meta.credits ?? []) {
                const key = `${c.role.toLowerCase()}::${c.name.toLowerCase()}`;
                if (!creditSeen.has(key)) {
                  creditSeen.add(key);
                  credits.push(c);
                }
              }
              recordContrib(id, true, Date.now() - t0, '歌曲信息');
            }
          } catch (err) {
            recordContrib(
              id,
              false,
              Date.now() - t0,
              undefined,
              err instanceof Error ? err.message : String(err),
            );
          }
        }
      }

      // Comments
      if (provider.getComments && variant) {
        const t0 = Date.now();
        try {
          const list = await provider.getComments(enrichedTrack, variant, {
            config: state.config,
            db,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (list.length > 0) {
            comments.push(...list);
            recordContrib(id, true, Date.now() - t0, '热评');
          }
        } catch (err) {
          recordContrib(
            id,
            false,
            Date.now() - t0,
            undefined,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }),
  );

  lyrics.sort((a, b) => scoreLyricBundle(b) - scoreLyricBundle(a));
  comments.sort((a, b) => b.likedCount - a.likedCount);

  if (isrc && !enrichedTrack.isrc) {
    enrichedTrack.isrc = isrc;
  }

  const dossier: TrackDossier = {
    canonicalId: enrichedTrack.canonicalId,
    track: enrichedTrack,
    isrc,
    bpm,
    musicalKey,
    replayGainDb,
    releaseDate,
    recordLabel,
    language,
    explicit,
    listeners,
    playcount,
    genres: Array.from(genresSet),
    tags: Array.from(tagsSet),
    intro,
    wikiSummary,
    credits,
    lyrics,
    comments,
    providerStatus,
    fetchedAt: new Date().toISOString(),
  };

  db.setCache(cacheKey, dossier, 15 * 60 * 1000);
  return dossier;
}
