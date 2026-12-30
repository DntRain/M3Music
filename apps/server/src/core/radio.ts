import {
  buildCanonicalTrack,
  normalizeTrackText,
  pickPrimarySource,
  type CanonicalTrack,
  type ProviderId,
  type ProviderSearchStatus,
  type RadioFeedRequest,
  type RadioFeedResponse,
  type RadioFeedTrack,
  type RadioMode,
  type RadioSeed,
  type RadioSourceMeta,
  type SourceVariant,
} from '@m3/shared';
import {
  buildFallbackSearchQuery,
  MIN_FALLBACK_SCORE,
  scoreFallbackCandidate,
} from './fallback.js';
import {
  normalizeSearchPageResult,
  type MusicProvider,
} from '../providers/base.js';
import type { ProviderRegistry } from '../providers/registry.js';
import type { M3Database } from '../storage/db.js';

const RADIO_PROVIDER_ORDER: ProviderId[] = [
  'netease',
  'qqmusic',
  'bilibili',
  'ytmusic',
  'apple',
  'deezer',
  'subsonic',
  'local',
];

const CROSS_SOURCE_RESOLVE_ORDER: ProviderId[] = [
  'bilibili',
  'ytmusic',
  'qqmusic',
  'deezer',
  'apple',
];

const DEFAULT_FALLBACK_STYLES = [
  '独立流行',
  'City Pop',
  'R&B',
  '华语民谣',
  '爵士轻音乐',
];

function classifyRadioMode(
  provider: MusicProvider,
  loggedIn: boolean,
): RadioSourceMeta['mode'] {
  switch (provider.manifest.id) {
    case 'ytmusic':
    case 'qqmusic':
    case 'bilibili':
    case 'deezer':
    case 'subsonic':
      return 'native';
    case 'apple':
      return loggedIn ? 'native' : 'random';
    case 'netease':
      return 'cross-source';
    case 'local':
    default:
      return 'random';
  }
}

function isPlayableVariant(v: SourceVariant): boolean {
  return v.playbackKind !== 'external';
}

function isFullLengthVariant(v: SourceVariant): boolean {
  return (
    v.playbackKind === 'local' ||
    v.playbackKind === 'direct' ||
    v.playbackKind === 'youtube' ||
    v.playbackKind === 'musickit'
  );
}

function hasPlayableSource(track: CanonicalTrack): boolean {
  return track.sources.some(isPlayableVariant);
}

function buildNormalizedTrackKey(title: string, artists: string[]): string {
  const normTitle = normalizeTrackText(title);
  const firstArtist = normalizeTrackText(artists[0] ?? '');
  return `${normTitle}::${firstArtist}`;
}

function pickTasteSeedFromDatabase(
  db: M3Database,
  dislikedIds: Set<string>,
  preferredProvider: ProviderId,
): { seed: RadioSeed; originLabel: string } | null {
  const saved = db.listSavedTracks();
  const history = db.listPlayHistory(40);

  const pool: Array<{ track: CanonicalTrack; origin: 'saved' | 'history' }> = [];
  const seen = new Set<string>();

  // Weight saved tracks higher (appear twice in candidate pool)
  for (const entry of saved.slice(0, 40)) {
    if (dislikedIds.has(entry.track.canonicalId)) continue;
    if (seen.has(entry.track.canonicalId)) continue;
    seen.add(entry.track.canonicalId);
    pool.push({ track: entry.track, origin: 'saved' });
    pool.push({ track: entry.track, origin: 'saved' });
  }

  for (const entry of history) {
    if (dislikedIds.has(entry.track.canonicalId)) continue;
    if (seen.has(entry.track.canonicalId)) continue;
    seen.add(entry.track.canonicalId);
    pool.push({ track: entry.track, origin: 'history' });
  }

  if (pool.length === 0) return null;

  const picked = pool[Math.floor(Math.random() * pool.length)]!;
  const matchedVariant =
    picked.track.sources.find((s) => s.provider === preferredProvider) ??
    picked.track.sources.find((s) => s.provider === picked.track.primarySource) ??
    picked.track.sources[0];

  return {
    seed: {
      title: picked.track.title,
      artists: picked.track.artists,
      canonicalId: picked.track.canonicalId,
      provider: matchedVariant?.provider ?? picked.track.primarySource,
      providerTrackId: matchedVariant?.providerTrackId,
    },
    originLabel:
      picked.origin === 'saved'
        ? `收藏品味 · ${picked.track.title}`
        : `听歌品味 · ${picked.track.title}`,
  };
}

async function resolvePlayableVariantForTrack(
  track: CanonicalTrack,
  registry: ProviderRegistry,
  db: M3Database,
  timeoutMs = 3500,
): Promise<SourceVariant | null> {
  const req = {
    title: track.title,
    artists: track.artists,
    album: track.album,
    durationMs: track.durationMs,
    isrc: track.isrc,
    canonicalId: track.canonicalId,
    versionTag: track.versionTag,
  };
  const query = buildFallbackSearchQuery(req);
  if (!query) return null;

  const candidates = CROSS_SOURCE_RESOLVE_ORDER.map((id) =>
    registry.getProvider(id),
  ).filter((p): p is MusicProvider => {
    if (!p || !p.search) return false;
    if (p.manifest.id === track.primarySource) return false;
    const state = registry.getResolvedState(p);
    return state.enabled && state.configured;
  });

  const targets = candidates.slice(0, 3);
  if (targets.length === 0) return null;

  const settled = await Promise.allSettled(
    targets.map(async (provider) => {
      const state = registry.getResolvedState(provider);
      const raw = await provider.search!(
        query,
        5,
        {
          config: state.config,
          db,
          signal: AbortSignal.timeout(timeoutMs),
        },
        { page: 1 },
      );
      const page = normalizeSearchPageResult(raw, 5);
      return page.items.filter(isPlayableVariant);
    }),
  );

  let bestFull: { variant: SourceVariant; score: number } | null = null;
  let bestAny: { variant: SourceVariant; score: number } | null = null;

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const v of res.value) {
      const score = scoreFallbackCandidate(req, v);
      if (score < MIN_FALLBACK_SCORE) continue;
      if (isFullLengthVariant(v) && (!bestFull || score > bestFull.score)) {
        bestFull = { variant: v, score };
      }
      if (!bestAny || score > bestAny.score) {
        bestAny = { variant: v, score };
      }
    }
  }

  // Never attach an unverified/wrong track just to fill a playable slot
  return bestFull?.variant ?? bestAny?.variant ?? null;
}

export function listAvailableRadioSources(
  registry: ProviderRegistry,
): RadioSourceMeta[] {
  const active: RadioSourceMeta[] = [];
  const all = registry.getAllProviders();

  const ordered = [
    ...RADIO_PROVIDER_ORDER.map((id) =>
      all.find((p) => p.manifest.id === id),
    ).filter((p): p is MusicProvider => Boolean(p)),
    ...all.filter((p) => !RADIO_PROVIDER_ORDER.includes(p.manifest.id)),
  ];

  for (const p of ordered) {
    if (!p.getRadioFeed) continue;
    const state = registry.getResolvedState(p);
    if (!state.enabled || !state.configured) continue;
    const account = p.getAccountSummary?.(state.config);
    if (p.manifest.id === 'qqmusic' && account?.hasPersonalRecommendations === false) continue;
    const loggedIn = Boolean(account?.loggedIn);
    active.push({
      id: p.manifest.id,
      name: p.manifest.name,
      shortName: p.manifest.shortName,
      mode: classifyRadioMode(p, loggedIn),
      loggedIn,
    });
  }
  return active;
}

export async function getRadioFeed(
  registry: ProviderRegistry,
  db: M3Database,
  request: RadioFeedRequest = {},
  timeoutMs = 8000,
): Promise<RadioFeedResponse> {
  const limit = Math.min(Math.max(request.limit ?? 12, 1), 30);
  const availableSources = listAvailableRadioSources(registry);

  // Strictly single-platform selection
  const requestedId = request.source;
  const resolvedSourceId = requestedId ?? availableSources[0]?.id ?? 'netease';
  const targetProvider = availableSources.some((s) => s.id === resolvedSourceId)
    ? registry.getProvider(resolvedSourceId)
    : undefined;

  const dislikedIds = db.listRadioDislikeIds();
  const excludeCanonical = new Set<string>([
    ...dislikedIds,
    ...(request.excludeIds ?? []),
  ]);
  const excludeProviderIds = new Set<string>(request.excludeIds ?? []);

  // Determine roaming mode: style | seed (current song) | taste (user's favorites/history)
  let effectiveMode: RadioMode =
    request.mode ??
    (request.style?.trim()
      ? 'style'
      : request.seedTrack
        ? 'seed'
        : 'taste');
  let effectiveStyle = request.style?.trim() || undefined;
  let effectiveSeed: RadioSeed | undefined = request.seedTrack;
  let seedLabel: string | undefined;

  if (effectiveMode === 'style' && effectiveStyle) {
    seedLabel = `风格 · ${effectiveStyle}`;
    effectiveSeed = undefined;
  } else if (effectiveMode === 'seed' && effectiveSeed) {
    seedLabel = `循迹 · ${effectiveSeed.title}${effectiveSeed.artists[0] ? ` - ${effectiveSeed.artists[0]}` : ''}`;
    effectiveStyle = undefined;
  } else if (resolvedSourceId === 'qqmusic') {
    // QQ personal radio uses its own listening profile, even with an empty local library.
    effectiveMode = 'taste';
    effectiveSeed = undefined;
    effectiveStyle = undefined;
    seedLabel = 'QQ音乐 · 猜你喜欢';
  } else {
    // Taste mode: derive seed from user's own saved tracks & listening history
    effectiveMode = 'taste';
    const taste = pickTasteSeedFromDatabase(db, dislikedIds, resolvedSourceId);
    if (taste) {
      effectiveSeed = taste.seed;
      seedLabel = taste.originLabel;
    } else if (effectiveSeed) {
      seedLabel = `循迹 · ${effectiveSeed.title}`;
    } else {
      // Brand new user with empty library & history: use a curated style instead of hot charts
      effectiveStyle =
        DEFAULT_FALLBACK_STYLES[
          Math.floor(Math.random() * DEFAULT_FALLBACK_STYLES.length)
        ]!;
      seedLabel = `默认风格 · ${effectiveStyle}`;
    }
  }

  const providerStatus: Record<string, ProviderSearchStatus> = {};
  const cursors: Record<string, string> = { ...(request.cursors ?? {}) };
  let rawItems: SourceVariant[] = [];
  let rawReason: string | undefined;

  if (!targetProvider?.getRadioFeed) {
    providerStatus[resolvedSourceId] = {
      ok: false, count: 0, ms: 0, error: '音源未启用或未配置，请在设置中选择可用的漫游音源',
    };
  } else {
    const id = targetProvider.manifest.id;
    const state = registry.getResolvedState(targetProvider);
    const t0 = Date.now();
    try {
      const res = await targetProvider.getRadioFeed(
        {
          config: state.config,
          db,
          signal: AbortSignal.timeout(timeoutMs),
        },
        {
          limit: Math.max(limit + 6, 16),
          style: effectiveStyle,
          channel: request.channel,
          seedTrack: effectiveSeed,
          cursor: request.cursors?.[id],
          excludeProviderIds,
        },
      );
      if (res.nextCursor) {
        cursors[id] = res.nextCursor;
      } else {
        delete cursors[id];
      }
      rawItems = res.items;
      rawReason = res.reason;
      providerStatus[id] = {
        ok: true,
        count: res.items.length,
        ms: Date.now() - t0,
      };
    } catch (err) {
      providerStatus[id] = {
        ok: false,
        count: 0,
        ms: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const seedNormKey = effectiveSeed
    ? buildNormalizedTrackKey(effectiveSeed.title, effectiveSeed.artists)
    : undefined;
  const seenCanonical = new Set<string>();
  const seenNormKeys = new Set<string>();
  const feedTracks: RadioFeedTrack[] = [];

  for (const variant of rawItems) {
    const track = buildCanonicalTrack([variant]);
    const normKey = buildNormalizedTrackKey(track.title, track.artists);

    if (excludeCanonical.has(track.canonicalId)) continue;
    if (seedNormKey && normKey === seedNormKey) continue;
    if (
      effectiveSeed?.canonicalId &&
      track.canonicalId === effectiveSeed.canonicalId
    ) {
      continue;
    }
    if (seenCanonical.has(track.canonicalId) || seenNormKeys.has(normKey)) {
      continue;
    }

    const item: RadioFeedTrack = {
      track,
      sourceProvider: resolvedSourceId,
      reason: rawReason ?? seedLabel,
    };

    seenCanonical.add(track.canonicalId);
    seenNormKeys.add(normKey);
    feedTracks.push(item);
    if (feedTracks.length >= limit) break;
  }

  // Cross-source playability enrichment for external-only tracks (e.g., NetEase)
  const unplayableTargets = feedTracks
    .filter((ft) => !hasPlayableSource(ft.track))
    .slice(0, 6);

  if (unplayableTargets.length > 0) {
    await Promise.allSettled(
      unplayableTargets.map(async (ft) => {
        const matched = await resolvePlayableVariantForTrack(
          ft.track,
          registry,
          db,
          3500,
        );
        if (!matched) return;
        const mergedSources = [...ft.track.sources, matched];
        const primary = pickPrimarySource(mergedSources);
        ft.track = {
          ...ft.track,
          primarySource: primary,
          sources: mergedSources,
          coverUrl: ft.track.coverUrl ?? matched.coverUrl,
          durationMs: ft.track.durationMs ?? matched.durationMs,
        };
        if (ft.reason && !ft.reason.includes('跨源')) {
          ft.reason = `${ft.reason} · 跨源播放`;
        }
      }),
    );
  }

  const sortedTracks = [
    ...feedTracks.filter((ft) => hasPlayableSource(ft.track)),
    ...feedTracks.filter((ft) => !hasPlayableSource(ft.track)),
  ].slice(0, limit);

  return {
    source: resolvedSourceId,
    mode: effectiveMode,
    ...(effectiveStyle ? { style: effectiveStyle } : {}),
    ...(request.channel ? { channel: request.channel } : {}),
    ...(seedLabel ? { seedLabel } : {}),
    tracks: sortedTracks,
    cursors,
    providerStatus,
    availableSources,
    fetchedAt: new Date().toISOString(),
  };
}
