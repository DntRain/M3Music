import {
  artistAppearsInText,
  artistsNamesMatch,
  containsAtBoundary,
  detectTrackVersion,
  isCompilationOrNonSongTitle,
  normalizeArtistList,
  normalizeRawTextForArtistLookup,
  normalizeTitleForMatch,
  normalizeTrackText,
  tracksMatch,
  type FallbackResolveRequest,
  type FallbackResolveResponse,
  type ProviderId,
  type ProviderSearchStatus,
  type SourceVariant,
} from '@m3/shared';
import {
  normalizeSearchPageResult,
  type MusicProvider,
} from '../providers/base.js';
import type { ProviderRegistry } from '../providers/registry.js';
import type { M3Database } from '../storage/db.js';

const PLAYABLE_FALLBACK_ORDER: ProviderId[] = [
  'local',
  'subsonic',
  'qqmusic',
  'bilibili',
  'ytmusic',
  'apple',
  'deezer',
];

const GENERIC_ARTIST_PATTERNS = [
  /^未知艺人$/,
  /^unknown artist$/i,
  /^bilibili\s*up主$/i,
  /^youtube\s*music$/i,
  /^deezer$/i,
  /^subsonic$/i,
  /^various artists$/i,
];

function isPlayableInApp(v: SourceVariant): boolean {
  if (v.playbackKind === 'local' || v.playbackKind === 'direct') {
    return Boolean(v.streamUrl);
  }
  if (v.playbackKind === 'youtube') {
    return Boolean(v.videoId);
  }
  if (v.playbackKind === 'musickit') {
    return Boolean(v.providerTrackId);
  }
  if (v.playbackKind === 'preview') {
    return Boolean(v.previewUrl);
  }
  return false;
}

function isFullLengthPlayback(kind: SourceVariant['playbackKind']): boolean {
  return (
    kind === 'local' ||
    kind === 'direct' ||
    kind === 'musickit' ||
    kind === 'youtube'
  );
}

function cleanArtistForQuery(raw?: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*VEVO$/i, '')
    .trim();
  if (!cleaned) return '';
  if (GENERIC_ARTIST_PATTERNS.some((re) => re.test(cleaned))) return '';
  return cleaned;
}

function cleanTitleForQuery(raw: string): string {
  return raw
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*(?:official|mv|video|audio|lyrics|4k|hd|hi-res|flac|无损|高音质)[^\]]*\]/gi, ' ')
    .replace(/\([^)]*(?:official|mv|video|audio|lyrics|4k|hd|remaster|explicit)[^)]*\)/gi, ' ')
    .replace(/[《》「」『』]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildFallbackSearchQuery(req: FallbackResolveRequest): string {
  const cleanTitle = cleanTitleForQuery(req.title) || req.title.trim();
  const primaryArtist = cleanArtistForQuery(req.artists[0]);
  if (!primaryArtist) return cleanTitle;

  const normTitle = normalizeTrackText(cleanTitle);
  const normArtist = normalizeTrackText(primaryArtist);
  if (normArtist && normTitle.includes(normArtist)) {
    return cleanTitle;
  }
  return `${cleanTitle} ${primaryArtist}`.trim();
}

export const MIN_FALLBACK_SCORE = 60;
const STRONG_FALLBACK_SCORE = 82;

function hasCjkChars(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text);
}

export function scoreFallbackCandidate(
  req: FallbackResolveRequest,
  cand: SourceVariant,
): number {
  if (!isPlayableInApp(cand)) return -1000;
  if (req.preferFullLengthOnly && !isFullLengthPlayback(cand.playbackKind)) {
    return -1000;
  }

  const targetMeta = {
    title: req.title,
    artists: req.artists,
    album: req.album,
    durationMs: req.durationMs,
    isrc: req.isrc,
    versionTag: req.versionTag ?? detectTrackVersion(req.title, req.album),
  };

  const candWithVersion: SourceVariant =
    cand.versionTag !== undefined
      ? cand
      : { ...cand, versionTag: detectTrackVersion(cand.title, cand.album) };

  // Hard Gate 0: Never match a single song to a compilation/medley/tutorial/reaction/AI edit
  if (
    !isCompilationOrNonSongTitle(req.title) &&
    isCompilationOrNonSongTitle(cand.title)
  ) {
    return -1000;
  }

  // Hard Gate 1: Strict version consistency (never swap studio original for cover/instrumental/remix/live)
  const targetVer = targetMeta.versionTag;
  const candVer = candWithVersion.versionTag;
  if (targetVer !== candVer) {
    return -1000;
  }

  // Hard Gate 2: Duration sanity check for full-length sources (blocks medleys, wrong tracks, short clips)
  const isPreview = cand.playbackKind === 'preview';
  let durationScore = 0;
  if (
    !isPreview &&
    req.durationMs &&
    cand.durationMs &&
    req.durationMs > 0 &&
    cand.durationMs > 0
  ) {
    const diffSec = Math.abs(req.durationMs - cand.durationMs) / 1000;
    const ratio = cand.durationMs / req.durationMs;
    const maxDiffSec = cand.provider === 'bilibili' ? 55 : 35;
    const maxRatio = cand.provider === 'bilibili' ? 1.45 : 1.35;
    const minRatio = cand.provider === 'bilibili' ? 0.62 : 0.68;

    if (diffSec > maxDiffSec || ratio > maxRatio || ratio < minRatio) {
      return -1000;
    }
    if (diffSec <= 8) durationScore = 14;
    else if (diffSec <= 18) durationScore = 8;
    else if (diffSec <= 30) durationScore = 2;
    else durationScore = -8;
  }

  const targetArtists = normalizeArtistList(req.artists).filter(
    (a) => a && !GENERIC_ARTIST_PATTERNS.some((re) => re.test(a)),
  );
  const candArtists = normalizeArtistList(cand.artists).filter(
    (a) => a && !GENERIC_ARTIST_PATTERNS.some((re) => re.test(a)),
  );
  const allArtists = Array.from(new Set([...targetArtists, ...candArtists]));

  const normTargetTitle = normalizeTitleForMatch(req.title, allArtists);
  const normCandTitle = normalizeTitleForMatch(cand.title, allArtists);
  if (!normTargetTitle || !normCandTitle) return -1000;

  // Hard Gate 3: Title MUST genuinely match (exact or high-overlap boundary containment)
  const exactMatch = tracksMatch(targetMeta, candWithVersion);
  let titleScore = 0;
  let titleIsExact = false;

  if (exactMatch) {
    titleScore = 54;
    titleIsExact = normTargetTitle === normCandTitle;
  } else if (normTargetTitle === normCandTitle) {
    titleScore = 50;
    titleIsExact = true;
  } else if (
    normTargetTitle.length >= 2 &&
    normCandTitle.length >= 2 &&
    (containsAtBoundary(normCandTitle, normTargetTitle) ||
      containsAtBoundary(normTargetTitle, normCandTitle))
  ) {
    const minLen = Math.min(normTargetTitle.length, normCandTitle.length);
    const maxLen = Math.max(normTargetTitle.length, normCandTitle.length);
    if (minLen / maxLen >= 0.72) {
      titleScore = 36;
    } else {
      return -1000;
    }
  } else {
    return -1000;
  }

  // Hard Gate 4: Artist MUST match when target artist is known
  let artistScore = 0;
  if (targetArtists.length > 0) {
    const rawCandTitle = normalizeRawTextForArtistLookup(cand.title);
    const rawTargetTitle = normalizeRawTextForArtistLookup(req.title);
    const artistMatched =
      targetArtists.some((ta) =>
        candArtists.some((ca) => artistsNamesMatch(ta, ca)),
      ) ||
      artistAppearsInText(targetArtists, rawCandTitle) ||
      artistAppearsInText(candArtists, rawTargetTitle);

    if (artistMatched) {
      artistScore = 24;
    } else {
      // Narrow cross-script exception for official music catalogs (e.g. CJK artist vs Romanized artist
      // not in alias table), ONLY when title is an exact match AND duration agrees within 10s.
      const diffScript =
        cand.provider !== 'bilibili' &&
        candArtists.length > 0 &&
        hasCjkChars(targetArtists.join(' ')) !== hasCjkChars(candArtists.join(' '));
      const tightDuration =
        !isPreview &&
        Boolean(req.durationMs && cand.durationMs) &&
        Math.abs((req.durationMs ?? 0) - (cand.durationMs ?? 0)) <= 10_000;

      if (diffScript && titleIsExact && normTargetTitle.length >= 2 && tightDuration) {
        artistScore = 4;
      } else {
        return -1000;
      }
    }
  } else if (!titleIsExact) {
    // Without known artist, require exact title match to avoid guessing wrong songs
    return -1000;
  }

  let score = titleScore + artistScore + durationScore;
  if (exactMatch) {
    score += 8;
  }

  // Playback quality & reliability preference
  switch (cand.playbackKind) {
    case 'local':
      score += 14;
      break;
    case 'direct':
      score += 12;
      break;
    case 'musickit':
      score += 10;
      break;
    case 'youtube':
      score += 9;
      break;
    case 'preview':
      score -= 12;
      break;
    default:
      return -1000;
  }

  return score;
}

function isProviderLikelyPlayable(
  provider: MusicProvider,
  config: Record<string, unknown>,
  preferFullLengthOnly: boolean,
): boolean {
  const id = provider.manifest.id;
  if (!PLAYABLE_FALLBACK_ORDER.includes(id)) return false;
  if (preferFullLengthOnly && id === 'deezer') return false;
  // Unauthenticated QQ Music only returns external/VIP-limited links, skip if not logged in
  if (id === 'qqmusic') {
    const acct = provider.getAccountSummary?.(config);
    if (!acct?.loggedIn) return false;
  }
  if (preferFullLengthOnly && id === 'apple') {
    const acct = provider.getAccountSummary?.(config);
    if (!acct?.loggedIn) return false;
  }
  return true;
}

export async function resolveFallbackSources(
  registry: ProviderRegistry,
  db: M3Database,
  req: FallbackResolveRequest,
  opts: {
    timeoutMs?: number;
    earlyExitGraceMs?: number;
  } = {},
): Promise<FallbackResolveResponse> {
  const startedAt = Date.now();
  const timeoutMs = opts.timeoutMs ?? 3800;
  const earlyExitGraceMs = opts.earlyExitGraceMs ?? 240;
  const excludeSet = new Set<ProviderId>(req.excludeProviders ?? []);
  const preferFullOnly = Boolean(req.preferFullLengthOnly);

  const query = buildFallbackSearchQuery(req);
  if (!query) {
    return {
      variants: [],
      providerStatus: {},
      elapsedMs: Date.now() - startedAt,
    };
  }

  const candidateProviders: MusicProvider[] = PLAYABLE_FALLBACK_ORDER.map((id) =>
    registry.getProvider(id),
  ).filter((p): p is MusicProvider => {
    if (!p?.search) return false;
    if (excludeSet.has(p.manifest.id)) return false;
    const state = registry.getResolvedState(p);
    if (!state.enabled || !state.configured) return false;
    return isProviderLikelyPlayable(p, state.config, preferFullOnly);
  });

  if (candidateProviders.length === 0) {
    return {
      variants: [],
      providerStatus: {},
      elapsedMs: Date.now() - startedAt,
    };
  }

  // Two editions can have identical title/artist text. Never reuse a different
  // edition or a source which has since been disabled or signed out.
  const cacheKey = 'fallback_v3:' + JSON.stringify([
    req.title, req.artists, req.album, req.durationMs, req.isrc, req.versionTag,
    preferFullOnly, candidateProviders.map((p) => p.manifest.id),
  ]);
  const cached = db.getCache<FallbackResolveResponse>(cacheKey);
  if (cached && cached.variants.length > 0) {
    return {
      ...cached,
      elapsedMs: Date.now() - startedAt,
      fromCache: true,
    };
  }

  const providerStatus: Record<string, ProviderSearchStatus> = {};
  const scoredCandidates: Array<{ variant: SourceVariant; score: number }> = [];

  const finalize = (): FallbackResolveResponse => {
    scoredCandidates.sort((a, b) => b.score - a.score);
    const seenProviders = new Set<ProviderId>();
    const variants: SourceVariant[] = [];
    for (const entry of scoredCandidates) {
      if (entry.score < MIN_FALLBACK_SCORE) continue;
      // Keep at most one highest-confidence verified variant per provider
      if (seenProviders.has(entry.variant.provider)) continue;
      seenProviders.add(entry.variant.provider);
      variants.push(entry.variant);
      if (variants.length >= 6) break;
    }

    const response: FallbackResolveResponse = {
      variants,
      ...(variants[0] ? { bestVariant: variants[0] } : {}),
      providerStatus,
      elapsedMs: Date.now() - startedAt,
    };
    if (variants.length > 0) {
      db.setCache(cacheKey, response, 20 * 60 * 1000);
    }
    return response;
  };

  // Step 0: Fast local library check before hitting remote network
  const localProv = candidateProviders.find((p) => p.manifest.id === 'local');
  if (localProv?.search) {
    const t0 = Date.now();
    try {
      const state = registry.getResolvedState(localProv);
      const raw = await localProv.search(query, 6, { config: state.config, db }, { page: 1 });
      const page = normalizeSearchPageResult(raw, 6);
      let bestLocal = -1000;
      for (const v of page.items) {
        const s = scoreFallbackCandidate(req, v);
        if (s > bestLocal) bestLocal = s;
        if (s >= MIN_FALLBACK_SCORE) scoredCandidates.push({ variant: v, score: s });
      }
      providerStatus.local = {
        ok: true,
        count: page.items.length,
        ms: Date.now() - t0,
      };
      if (bestLocal >= STRONG_FALLBACK_SCORE) {
        return finalize();
      }
    } catch (err) {
      providerStatus.local = {
        ok: false,
        count: 0,
        ms: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Step 1: Parallel early-exit race across remote playable providers
  const remoteProviders = candidateProviders.filter((p) => p.manifest.id !== 'local');
  if (remoteProviders.length === 0) {
    return finalize();
  }

  const raceController = new AbortController();
  await new Promise<void>((resolveRace) => {
    let settled = false;
    let remaining = remoteProviders.length;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;

    const finishRace = () => {
      if (settled) return;
      settled = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      raceController.abort();
      resolveRace();
    };

    const hardTimer = setTimeout(finishRace, timeoutMs);

    for (const provider of remoteProviders) {
      const id = provider.manifest.id;
      const state = registry.getResolvedState(provider);
      const t0 = Date.now();

      void (async () => {
        try {
          const raw = await provider.search!(
            query,
            6,
            {
              config: state.config,
              db,
              signal: raceController.signal,
            },
            { page: 1 },
          );
          if (settled) return;
          const page = normalizeSearchPageResult(raw, 6);
          let hasStrongFullMatch = false;
          for (const v of page.items) {
            const s = scoreFallbackCandidate(req, v);
            if (s >= MIN_FALLBACK_SCORE) {
              scoredCandidates.push({ variant: v, score: s });
              if (s >= STRONG_FALLBACK_SCORE && isFullLengthPlayback(v.playbackKind)) {
                hasStrongFullMatch = true;
              }
            }
          }
          providerStatus[id] = {
            ok: true,
            count: page.items.length,
            ms: Date.now() - t0,
          };

          if (hasStrongFullMatch && !graceTimer && !settled) {
            graceTimer = setTimeout(finishRace, earlyExitGraceMs);
          }
        } catch (err) {
          if (!raceController.signal.aborted) {
            providerStatus[id] = {
              ok: false,
              count: 0,
              ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        } finally {
          remaining -= 1;
          if (remaining <= 0) {
            finishRace();
          }
        }
      })();
    }
  });

  return finalize();
}
