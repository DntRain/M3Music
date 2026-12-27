import type {
  CanonicalTrack,
  CloudPlaylistSummary,
  LyricBundle,
  ProviderManifest,
  RadioSeed,
  SourceVariant,
  TrackComment,
  TrackCredit,
} from '@m3/shared';
import type { M3Database } from '../storage/db.js';

export interface ProviderRuntimeContext {
  config: Record<string, unknown>;
  db: M3Database;
  signal?: AbortSignal;
}

export interface ProviderMetadataResult {
  isrc?: string;
  bpm?: number;
  musicalKey?: string;
  replayGainDb?: number;
  releaseDate?: string;
  recordLabel?: string;
  language?: string;
  explicit?: boolean;
  listeners?: number;
  playcount?: number;
  genres?: string[];
  tags?: string[];
  intro?: string;
  wikiSummary?: string;
  credits?: TrackCredit[];
}

export interface ProviderSearchOptions {
  page?: number;
  cursor?: string;
}

export interface ProviderSearchPageResult {
  items: SourceVariant[];
  hasMore?: boolean;
  nextCursor?: string;
}

export interface ProviderRecommendationShelf {
  id: string;
  title: string;
  items: SourceVariant[];
}

export interface ProviderRadioOptions {
  limit: number;
  style?: string;
  channel?: string;
  seedTrack?: RadioSeed;
  cursor?: string;
  excludeProviderIds?: Set<string>;
}

export interface ProviderRadioFeedResult {
  items: SourceVariant[];
  nextCursor?: string;
  reason?: string;
}

export interface ProviderCloudPlaylistTracksResult {
  items: SourceVariant[];
  hasMore: boolean;
  nextCursor?: string;
  totalCount?: number;
  title?: string;
  coverUrl?: string;
}

export function normalizeSearchPageResult(
  raw: SourceVariant[] | ProviderSearchPageResult,
  limit: number,
): ProviderSearchPageResult {
  if (Array.isArray(raw)) {
    return { items: raw, hasMore: raw.length >= limit };
  }
  return raw;
}

export interface MusicProvider {
  manifest: ProviderManifest;
  isConfigured(config: Record<string, unknown>): boolean;
  search?(
    query: string,
    limit: number,
    ctx: ProviderRuntimeContext,
    opts?: ProviderSearchOptions,
  ): Promise<SourceVariant[] | ProviderSearchPageResult>;
  getRecommendations?(
    ctx: ProviderRuntimeContext,
    limit?: number,
  ): Promise<ProviderRecommendationShelf[]>;
  getRadioFeed?(
    ctx: ProviderRuntimeContext,
    opts: ProviderRadioOptions,
  ): Promise<ProviderRadioFeedResult>;
  listUserPlaylists?(
    ctx: ProviderRuntimeContext,
  ): Promise<CloudPlaylistSummary[]>;
  getUserPlaylistTracks?(
    playlistId: string,
    ctx: ProviderRuntimeContext,
    opts?: { page?: number; limit?: number; cursor?: string },
  ): Promise<ProviderCloudPlaylistTracksResult>;
  getLyrics?(
    track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<LyricBundle[]>;
  getComments?(
    track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<TrackComment[]>;
  getMetadata?(
    track: CanonicalTrack,
    variant: SourceVariant | undefined,
    ctx: ProviderRuntimeContext,
  ): Promise<ProviderMetadataResult | null>;
  getAccountSummary?(
    config: Record<string, unknown>,
  ): { loggedIn: boolean; displayName?: string; detail?: string } | undefined;
  verifyAccount?(
    ctx: ProviderRuntimeContext,
  ): Promise<{ loggedIn: boolean; displayName?: string; detail?: string }>;
  healthCheck?(ctx: ProviderRuntimeContext): Promise<{ ok: boolean; message: string }>;
}

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
