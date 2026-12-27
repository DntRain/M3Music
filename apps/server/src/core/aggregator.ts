import {
  buildCanonicalTrack,
  detectTrackVersion,
  normalizeArtistList,
  normalizeTrackText,
  pickPrimarySource,
  tokenizeSearchQuery,
  tracksMatch,
  type CanonicalTrack,
  type CloudPlaylistSummary,
  type CloudPlaylistsResponse,
  type CloudPlaylistTracksResponse,
  type ProviderId,
  type ProviderSearchStatus,
  type RecommendationShelf,
  type RecommendationsResponse,
  type SearchStreamEvent,
  type SourceVariant,
  type UnifiedSearchResponse,
} from '@m3/shared';
import {
  DEFAULT_USER_AGENT,
  normalizeSearchPageResult,
  type ProviderRecommendationShelf,
} from '../providers/base.js';
import type { ProviderRegistry } from '../providers/registry.js';

function combineAbortSignals(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Search provider timed out', 'TimeoutError'));
  }, timeoutMs);

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

function getProviderSearchTimeout(id: ProviderId, explicitMs?: number): number {
  if (explicitMs !== undefined) return explicitMs;
  if (id === 'local') return 2500;
  if (id === 'ytmusic' || id === 'bilibili') return 8500;
  return 6000;
}

export function computeTopMatchId(
  tracks: CanonicalTrack[],
  query?: string,
): string | undefined {
  if (tracks.length === 0 || !query?.trim()) return undefined;
  const top = tracks[0];
  const normQuery = normalizeTrackText(query);
  if (!normQuery) return undefined;

  const tokens = tokenizeSearchQuery(query);
  const normTitle = normalizeTrackText(top.title);
  const normArtists = normalizeArtistList(top.artists);
  const blob = `${normTitle} ${normArtists.join(' ')}`;

  if (normTitle === normQuery) {
    return top.canonicalId;
  }

  if (
    tokens.length >= 2 &&
    tokens.every((tok) => blob.includes(tok)) &&
    tokens.some((tok) => normTitle.includes(tok))
  ) {
    return top.canonicalId;
  }

  if (
    normTitle.startsWith(normQuery) &&
    normQuery.length >= 2 &&
    (top.sources.length >= 2 || tracks.length === 1)
  ) {
    return top.canonicalId;
  }

  return undefined;
}

export function clusterVariants(
  variants: SourceVariant[],
  query?: string,
): CanonicalTrack[] {
  const rankMap = new WeakMap<SourceVariant, number>();
  const providerRankCounters = new Map<ProviderId, number>();
  const clusters: SourceVariant[][] = [];

  for (const variant of variants) {
    const rank = providerRankCounters.get(variant.provider) ?? 0;
    providerRankCounters.set(variant.provider, rank + 1);
    rankMap.set(variant, rank);

    const versionedVariant: SourceVariant =
      variant.versionTag !== undefined
        ? variant
        : {
            ...variant,
            versionTag: detectTrackVersion(variant.title, variant.album),
          };
    rankMap.set(versionedVariant, rank);

    let matchedCluster: SourceVariant[] | undefined;
    for (const cluster of clusters) {
      // Avoid merging two different results from the exact same provider unless identical trackId
      const sameProvider = cluster.some((v) => v.provider === versionedVariant.provider);
      const exactSameId = cluster.some(
        (v) =>
          v.provider === versionedVariant.provider &&
          v.providerTrackId === versionedVariant.providerTrackId,
      );
      if (exactSameId) {
        matchedCluster = cluster;
        break;
      }
      if (sameProvider) continue;

      if (cluster[0] && tracksMatch(cluster[0], versionedVariant)) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster) {
      const duplicate = matchedCluster.some(
        (v) =>
          v.provider === versionedVariant.provider &&
          v.providerTrackId === versionedVariant.providerTrackId,
      );
      if (!duplicate) {
        matchedCluster.push(versionedVariant);
      }
    } else {
      clusters.push([versionedVariant]);
    }
  }

  const canonicals = clusters.map((cluster) => buildCanonicalTrack(cluster));

  const normQuery = query ? normalizeTrackText(query) : '';
  const tokens = query ? tokenizeSearchQuery(query) : [];
  const queryVersion = query ? detectTrackVersion(query) : undefined;

  canonicals.sort((a, b) => {
    const score = (track: CanonicalTrack) => {
      let s = 0;

      // RRF score preserving upstream provider ranking
      const bestRankByProvider = new Map<ProviderId, number>();
      for (const v of track.sources) {
        const r = rankMap.get(v) ?? 20;
        const cur = bestRankByProvider.get(v.provider);
        if (cur === undefined || r < cur) {
          bestRankByProvider.set(v.provider, r);
        }
      }
      for (const r of bestRankByProvider.values()) {
        s += 140 / (r + 3);
      }

      // Cross-source consensus & playability bonus
      s += Math.max(0, track.sources.length - 1) * 75;
      const hasPlayable = track.sources.some(
        (v) =>
          v.playbackKind === 'local' ||
          v.playbackKind === 'direct' ||
          v.playbackKind === 'musickit' ||
          v.playbackKind === 'youtube',
      );
      if (hasPlayable) s += 35;
      else if (track.sources.some((v) => v.playbackKind === 'preview')) s += 15;

      if (normQuery) {
        const normTitle = normalizeTrackText(track.title);
        const normArtists = normalizeArtistList(track.artists);
        const normAlbum = normalizeTrackText(track.album ?? '');
        const blob = `${normTitle} ${normArtists.join(' ')} ${normAlbum}`;

        if (normTitle === normQuery) {
          s += 260;
        } else if (normTitle.startsWith(normQuery) && normQuery.length >= 2) {
          s += 145;
        } else if (normArtists.includes(normQuery)) {
          s += 125;
        } else if (tokens.length >= 2) {
          let blobHits = 0;
          let titleHits = 0;
          let artistHits = 0;
          for (const tok of tokens) {
            if (blob.includes(tok)) blobHits += 1;
            if (normTitle.includes(tok)) titleHits += 1;
            if (normArtists.some((art) => art.includes(tok))) artistHits += 1;
          }
          if (blobHits === tokens.length) {
            s += 210 + (titleHits > 0 && artistHits > 0 ? 45 : 0);
          } else {
            s += Math.round((blobHits / tokens.length) * 110);
          }
        } else if (normTitle.includes(normQuery)) {
          s += 95;
        } else if (blob.includes(normQuery)) {
          s += 55;
        }
      }

      // Unrequested version / long non-music video penalty
      if (!queryVersion && track.versionTag) {
        if (track.versionTag === 'instrumental' || track.versionTag === 'cover') {
          s -= 75;
        } else if (track.versionTag === 'remix') {
          s -= 55;
        } else {
          s -= 25;
        }
      }

      if (
        track.sources.every((v) => v.provider === 'bilibili') &&
        (track.durationMs ?? 0) > 15 * 60 * 1000
      ) {
        s -= 90;
      }

      return s;
    };
    return score(b) - score(a);
  });

  return canonicals;
}

export interface UnifiedSearchOptions {
  providers?: ProviderId[];
  limitPerProvider?: number;
  timeoutMs?: number;
  page?: number;
  cursors?: Record<string, string>;
  refresh?: boolean;
  signal?: AbortSignal;
}

interface CachedProviderSearchPage {
  items: SourceVariant[];
  hasMore: boolean;
  nextCursor?: string;
}

export async function unifiedSearchStream(
  registry: ProviderRegistry,
  db: import('../storage/db.js').M3Database,
  query: string,
  options: UnifiedSearchOptions = {},
  onEvent?: (event: SearchStreamEvent) => void | Promise<void>,
): Promise<UnifiedSearchResponse> {
  const startedAt = Date.now();
  const limit = Math.min(Math.max(options.limitPerProvider ?? 25, 1), 50);
  const page = Math.max(1, options.page ?? 1);
  const filterSet =
    options.providers && options.providers.length > 0
      ? new Set(options.providers)
      : null;

  const activeProviders = registry.getAllProviders().filter((p) => {
    if (!p.search) return false;
    if (filterSet && !filterSet.has(p.manifest.id)) return false;
    const state = registry.getResolvedState(p);
    return state.enabled && state.configured;
  });

  const activeIds = activeProviders.map((p) => p.manifest.id);
  const pendingSet = new Set<ProviderId>(activeIds);
  const providerStatus: Record<string, ProviderSearchStatus> = {};
  const nextCursors: Record<string, string> = {};
  const allVariants: SourceVariant[] = [];
  const normQ = normalizeTrackText(query) || query.trim().toLowerCase();
  let cacheHits = 0;

  if (onEvent) {
    await onEvent({ type: 'init', query, providers: activeIds });
  }

  const buildSnapshot = (includePending: boolean): UnifiedSearchResponse => {
    const tracks = clusterVariants(allVariants, query);
    const hasMore = Object.values(providerStatus).some((s) => s.ok && s.hasMore);
    const topMatchId = computeTopMatchId(tracks, query);
    const pendingList = includePending ? Array.from(pendingSet) : undefined;

    return {
      query,
      tracks,
      rawVariantsCount: allVariants.length,
      providerStatus: { ...providerStatus },
      elapsedMs: Date.now() - startedAt,
      page,
      hasMore,
      ...(Object.keys(nextCursors).length > 0
        ? { nextCursors: { ...nextCursors } }
        : {}),
      ...(pendingList && pendingList.length > 0
        ? { pendingProviders: pendingList }
        : {}),
      ...(topMatchId ? { topMatchId } : {}),
    };
  };

  let eventChain: Promise<void> = Promise.resolve();
  const emitPartial = (completedProvider: ProviderId) => {
    if (!onEvent || options.signal?.aborted) return Promise.resolve();
    const snapshot = buildSnapshot(true);
    const pendingProviders = Array.from(pendingSet);
    eventChain = eventChain.then(() =>
      onEvent({
        type: 'partial',
        response: snapshot,
        completedProvider,
        pendingProviders,
      }),
    );
    return eventChain;
  };

  await Promise.all(
    activeProviders.map(async (provider) => {
      const t0 = Date.now();
      const id = provider.manifest.id;
      const state = registry.getResolvedState(provider);
      const cursor = options.cursors?.[id];
      const cacheKey = `search_v2:${id}:${normQ}:p${page}:l${limit}:${cursor || ''}`;

      if (!options.refresh && id !== 'local') {
        const cached = db.getCache<CachedProviderSearchPage>(cacheKey);
        if (cached) {
          cacheHits += 1;
          providerStatus[id] = {
            ok: true,
            count: cached.items.length,
            ms: Math.max(1, Date.now() - t0),
            hasMore: cached.hasMore,
            ...(cached.nextCursor ? { nextCursor: cached.nextCursor } : {}),
          };
          if (cached.nextCursor) {
            nextCursors[id] = cached.nextCursor;
          }
          allVariants.push(...cached.items);
          pendingSet.delete(id);
          await emitPartial(id);
          return;
        }
      }

      const providerTimeout = getProviderSearchTimeout(id, options.timeoutMs);
      const { signal, cleanup } = combineAbortSignals(
        options.signal,
        providerTimeout,
      );

      try {
        const raw = await provider.search!(
          query,
          limit,
          {
            config: state.config,
            db,
            signal,
          },
          { page, ...(cursor ? { cursor } : {}) },
        );
        const pageRes = normalizeSearchPageResult(raw, limit);
        const items = pageRes.items.map((v) =>
          v.versionTag !== undefined
            ? v
            : { ...v, versionTag: detectTrackVersion(v.title, v.album) },
        );
        const hasMore = Boolean(pageRes.hasMore);
        const nextCursor = pageRes.nextCursor?.trim() || undefined;

        providerStatus[id] = {
          ok: true,
          count: items.length,
          ms: Date.now() - t0,
          hasMore,
          ...(nextCursor ? { nextCursor } : {}),
        };
        if (nextCursor) {
          nextCursors[id] = nextCursor;
        }
        if (id !== 'local' && items.length > 0) {
          db.setCache(
            cacheKey,
            { items, hasMore, nextCursor } satisfies CachedProviderSearchPage,
            3 * 60 * 1000,
          );
        }
        allVariants.push(...items);
      } catch (err) {
        providerStatus[id] = {
          ok: false,
          count: 0,
          ms: Date.now() - t0,
          error: err instanceof Error ? err.message : String(err),
          hasMore: false,
        };
      } finally {
        cleanup();
      }

      pendingSet.delete(id);
      await emitPartial(id);
    }),
  );

  await eventChain;

  const finalSnapshot = buildSnapshot(false);
  const allFromCache =
    activeProviders.length > 0 && cacheHits === activeProviders.length;
  const finalResponse: UnifiedSearchResponse = {
    ...finalSnapshot,
    ...(allFromCache ? { fromCache: true } : {}),
  };

  if (onEvent && !options.signal?.aborted) {
    await onEvent({ type: 'done', response: finalResponse });
  }

  return finalResponse;
}

export async function unifiedSearch(
  registry: ProviderRegistry,
  db: import('../storage/db.js').M3Database,
  query: string,
  options: UnifiedSearchOptions = {},
): Promise<UnifiedSearchResponse> {
  return unifiedSearchStream(registry, db, query, options);
}

const RECOMMEND_PROVIDER_ORDER: ProviderId[] = [
  'ytmusic',
  'qqmusic',
  'apple',
  'bilibili',
  'deezer',
];

function shelfVariantsToCanonicalTracks(
  items: SourceVariant[],
): CanonicalTrack[] {
  const tracks: CanonicalTrack[] = [];
  const byId = new Map<string, CanonicalTrack>();
  for (const v of items) {
    const built = buildCanonicalTrack([v]);
    const existing = byId.get(built.canonicalId);
    if (existing) {
      const seen = existing.sources.some(
        (s) =>
          s.provider === v.provider && s.providerTrackId === v.providerTrackId,
      );
      if (!seen) {
        existing.sources.push(v);
        existing.primarySource = pickPrimarySource(existing.sources);
      }
      continue;
    }
    tracks.push(built);
    byId.set(built.canonicalId, built);
  }
  return tracks;
}

interface AuthorityChartSpec {
  id: string;
  title: string;
  subtitle: string;
  neteasePlaylistId?: number;
  appleRssUrl?: string;
}

const AUTHORITY_CHARTS: AuthorityChartSpec[] = [
  {
    id: 'authority_billboard',
    title: 'Billboard 公告牌热歌榜',
    subtitle: 'US · 全球权威单曲榜',
    neteasePlaylistId: 60198,
  },
  {
    id: 'authority_uk',
    title: 'UK 英国官方单曲榜',
    subtitle: 'Official Singles Chart',
    neteasePlaylistId: 180106,
  },
  {
    id: 'authority_oricon',
    title: '日本 Oricon 公信榜',
    subtitle: 'JP · Oricon Weekly',
    neteasePlaylistId: 60131,
  },
  {
    id: 'authority_beatport',
    title: 'Beatport 全球电子榜',
    subtitle: 'Global Electronic Chart',
    neteasePlaylistId: 3812895,
  },
  {
    id: 'authority_apple_us',
    title: 'Apple Music 全球热门榜',
    subtitle: 'US Top 25 · 实时更新',
    appleRssUrl:
      'https://rss.applemarketingtools.com/api/v2/us/music/most-played/25/songs.json',
  },
];

async function fetchAuthorityChartShelf(
  spec: AuthorityChartSpec,
  limit: number,
  timeoutMs: number,
): Promise<RecommendationShelf | null> {
  if (spec.neteasePlaylistId) {
    try {
      const res = await fetch(
        `https://music.163.com/api/v6/playlist/detail?id=${spec.neteasePlaylistId}&n=${Math.max(limit, 25)}`,
        {
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Referer: 'https://music.163.com/',
          },
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        playlist?: {
          tracks?: Array<{
            id?: number;
            name?: string;
            dt?: number;
            ar?: Array<{ name?: string }>;
            al?: { name?: string; picUrl?: string };
          }>;
        };
      };
      const variants: SourceVariant[] = (json.playlist?.tracks ?? [])
        .filter((t) => t.id && t.name)
        .slice(0, limit)
        .map((t): SourceVariant => {
          const artists =
            t.ar?.map((a) => a.name?.trim() ?? '').filter(Boolean) ?? [];
          return {
            provider: 'netease',
            providerTrackId: String(t.id),
            title: t.name!,
            artists: artists.length > 0 ? artists : ['未知艺人'],
            album: t.al?.name?.trim() || undefined,
            coverUrl: t.al?.picUrl?.replace(/^http:\/\//, 'https://'),
            durationMs: typeof t.dt === 'number' && t.dt > 0 ? t.dt : undefined,
            playbackKind: 'external',
            externalUrl: `https://music.163.com/#/song?id=${t.id}`,
            qualityLabel: '权威榜单',
          };
        });
      const tracks = shelfVariantsToCanonicalTracks(variants);
      if (tracks.length === 0) return null;
      return {
        id: spec.id,
        title: spec.title,
        subtitle: spec.subtitle,
        category: 'authority',
        provider: 'mixed',
        tracks,
      };
    } catch {
      return null;
    }
  }

  if (spec.appleRssUrl) {
    try {
      const res = await fetch(spec.appleRssUrl, {
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        feed?: {
          results?: Array<{
            id?: string;
            name?: string;
            artistName?: string;
            artworkUrl100?: string;
            url?: string;
            releaseDate?: string;
          }>;
        };
      };
      const variants: SourceVariant[] = (json.feed?.results ?? [])
        .filter((t) => t.id && t.name)
        .slice(0, limit)
        .map((t): SourceVariant => ({
          provider: 'apple',
          providerTrackId: String(t.id),
          title: t.name!,
          artists: t.artistName ? [t.artistName.trim()] : ['Apple Music'],
          coverUrl: t.artworkUrl100
            ? t.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.')
            : undefined,
          playbackKind: 'external',
          externalUrl: t.url || undefined,
          releaseDate: t.releaseDate || undefined,
          qualityLabel: '权威榜单',
        }));
      const tracks = shelfVariantsToCanonicalTracks(variants);
      if (tracks.length === 0) return null;
      return {
        id: spec.id,
        title: spec.title,
        subtitle: spec.subtitle,
        category: 'authority',
        provider: 'mixed',
        tracks,
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function getRecommendations(
  registry: ProviderRegistry,
  db: import('../storage/db.js').M3Database,
  options: {
    providers?: ProviderId[];
    refresh?: boolean;
    limitPerShelf?: number;
    timeoutMs?: number;
  } = {},
): Promise<RecommendationsResponse> {
  const sortedKey =
    options.providers && options.providers.length > 0
      ? [...options.providers].sort().join(',')
      : 'all';
  const cacheKey = `recommendations_v2:${sortedKey}`;
  if (!options.refresh) {
    const cached = db.getCache<RecommendationsResponse>(cacheKey);
    if (cached) return cached;
  }

  const limit = Math.min(Math.max(options.limitPerShelf ?? 20, 1), 40);
  const timeoutMs = options.timeoutMs ?? 8500;
  const filterSet =
    options.providers && options.providers.length > 0
      ? new Set(options.providers)
      : null;

  const activeProviders = registry.getAllProviders().filter((p) => {
    if (!p.getRecommendations) return false;
    if (filterSet && !filterSet.has(p.manifest.id)) return false;
    const state = registry.getResolvedState(p);
    return state.enabled && state.configured;
  });

  const providerStatus: Record<string, ProviderSearchStatus> = {};
  const rawShelvesByProvider = new Map<
    ProviderId,
    ProviderRecommendationShelf[]
  >();

  // Fetch authoritative global charts + per-platform recommendations in parallel
  const [authorityResults] = await Promise.all([
    !filterSet
      ? Promise.all(
          AUTHORITY_CHARTS.map((spec) =>
            fetchAuthorityChartShelf(spec, limit, Math.min(timeoutMs, 6500)),
          ),
        )
      : Promise.resolve([]),
    Promise.all(
      activeProviders.map(async (provider) => {
        const t0 = Date.now();
        const id = provider.manifest.id;
        const state = registry.getResolvedState(provider);
        try {
          const providerShelves = await provider.getRecommendations!(
            {
              config: state.config,
              db,
              signal: AbortSignal.timeout(timeoutMs),
            },
            limit,
          );
          const totalCount = providerShelves.reduce(
            (acc, s) => acc + s.items.length,
            0,
          );
          rawShelvesByProvider.set(id, providerShelves);
          providerStatus[id] = {
            ok: true,
            count: totalCount,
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
      }),
    ),
  ]);

  const orderedIds: ProviderId[] = [
    ...RECOMMEND_PROVIDER_ORDER.filter((id) => rawShelvesByProvider.has(id)),
    ...Array.from(rawShelvesByProvider.keys()).filter(
      (id) => !RECOMMEND_PROVIDER_ORDER.includes(id),
    ),
  ];

  const shelves: RecommendationShelf[] = [];

  for (const authShelf of authorityResults) {
    if (authShelf && authShelf.tracks.length > 0) {
      shelves.push(authShelf);
    }
  }

  for (const pid of orderedIds) {
    const providerShelves = rawShelvesByProvider.get(pid) ?? [];
    for (const rawShelf of providerShelves) {
      const tracks = shelfVariantsToCanonicalTracks(rawShelf.items);
      if (tracks.length === 0) continue;
      shelves.push({
        id: rawShelf.id,
        title: rawShelf.title,
        category: 'platform',
        provider: pid,
        tracks,
      });
    }
  }

  const response: RecommendationsResponse = {
    shelves,
    providerStatus,
    fetchedAt: new Date().toISOString(),
  };
  if (shelves.length > 0) {
    db.setCache(cacheKey, response, 15 * 60 * 1000);
  }
  return response;
}

const CLOUD_PLAYLIST_ORDER: ProviderId[] = [
  'ytmusic',
  'qqmusic',
  'apple',
  'bilibili',
];

export async function listCloudPlaylists(
  registry: ProviderRegistry,
  db: import('../storage/db.js').M3Database,
  options: {
    providers?: ProviderId[];
    refresh?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<CloudPlaylistsResponse> {
  const sortedKey =
    options.providers && options.providers.length > 0
      ? [...options.providers].sort().join(',')
      : 'all';
  const cacheKey = `cloud_playlists_v1:${sortedKey}`;
  if (!options.refresh) {
    const cached = db.getCache<CloudPlaylistsResponse>(cacheKey);
    if (cached) return cached;
  }

  const timeoutMs = options.timeoutMs ?? 9000;
  const filterSet =
    options.providers && options.providers.length > 0
      ? new Set(options.providers)
      : null;

  const activeProviders = registry.getAllProviders().filter((p) => {
    if (!p.listUserPlaylists) return false;
    if (filterSet && !filterSet.has(p.manifest.id)) return false;
    const state = registry.getResolvedState(p);
    return state.enabled && state.configured;
  });

  const providerStatus: Record<string, ProviderSearchStatus> = {};
  const byProvider = new Map<ProviderId, CloudPlaylistSummary[]>();

  await Promise.all(
    activeProviders.map(async (provider) => {
      const t0 = Date.now();
      const id = provider.manifest.id;
      const state = registry.getResolvedState(provider);
      try {
        const list = await provider.listUserPlaylists!({
          config: state.config,
          db,
          signal: AbortSignal.timeout(timeoutMs),
        });
        byProvider.set(id, list);
        providerStatus[id] = {
          ok: true,
          count: list.length,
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
    }),
  );

  const orderedIds: ProviderId[] = [
    ...CLOUD_PLAYLIST_ORDER.filter((id) => byProvider.has(id)),
    ...Array.from(byProvider.keys()).filter(
      (id) => !CLOUD_PLAYLIST_ORDER.includes(id),
    ),
  ];

  const playlists: CloudPlaylistSummary[] = [];
  for (const pid of orderedIds) {
    playlists.push(...(byProvider.get(pid) ?? []));
  }

  const response: CloudPlaylistsResponse = {
    playlists,
    providerStatus,
    fetchedAt: new Date().toISOString(),
  };
  if (playlists.length > 0) {
    db.setCache(cacheKey, response, 5 * 60 * 1000);
  }
  return response;
}

export async function getCloudPlaylistTracks(
  registry: ProviderRegistry,
  db: import('../storage/db.js').M3Database,
  providerId: ProviderId,
  playlistId: string,
  options: {
    page?: number;
    limit?: number;
    cursor?: string;
    title?: string;
    timeoutMs?: number;
  } = {},
): Promise<CloudPlaylistTracksResponse | null> {
  const provider = registry.getProvider(providerId);
  if (!provider?.getUserPlaylistTracks) return null;
  const state = registry.getResolvedState(provider);
  if (!state.enabled || !state.configured) return null;

  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const timeoutMs = options.timeoutMs ?? 9500;

  const res = await provider.getUserPlaylistTracks(
    playlistId,
    {
      config: state.config,
      db,
      signal: AbortSignal.timeout(timeoutMs),
    },
    {
      page,
      limit,
      ...(options.cursor ? { cursor: options.cursor } : {}),
    },
  );

  const tracks = shelfVariantsToCanonicalTracks(res.items);
  return {
    playlist: {
      id: playlistId,
      provider: providerId,
      title: res.title || options.title || playlistId,
      ...(res.totalCount !== undefined ? { trackCount: res.totalCount } : {}),
      ...(res.coverUrl ? { coverUrl: res.coverUrl } : {}),
    },
    tracks,
    page,
    hasMore: res.hasMore,
    ...(res.nextCursor ? { nextCursor: res.nextCursor } : {}),
    ...(res.totalCount !== undefined ? { totalCount: res.totalCount } : {}),
  };
}
