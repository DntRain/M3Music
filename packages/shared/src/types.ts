export type ProviderId =
  | 'qqmusic'
  | 'ytmusic'
  | 'apple'
  | 'netease'
  | 'bilibili'
  | 'deezer'
  | 'lrclib'
  | 'musicbrainz'
  | 'local'
  | 'subsonic'
  | 'spotify'
  | 'lastfm';

export type ProviderCapability =
  | 'search'
  | 'stream'
  | 'lyrics'
  | 'comments'
  | 'metadata'
  | 'library';

export type ProviderCategory = 'cn' | 'global' | 'local' | 'info';

export type PlaybackKind =
  | 'local'
  | 'direct'
  | 'musickit'
  | 'youtube'
  | 'preview'
  | 'external';

export type TrackVersionTag =
  | 'live'
  | 'instrumental'
  | 'remix'
  | 'cover'
  | 'acoustic';

export type SearchEntityType = 'track' | 'artist' | 'album' | 'playlist';

export interface SourceVariant {
  provider: ProviderId;
  providerTrackId: string;
  title: string;
  artists: string[];
  album?: string;
  coverUrl?: string;
  durationMs?: number;
  playbackKind: PlaybackKind;
  streamUrl?: string;
  previewUrl?: string;
  videoId?: string;
  externalUrl?: string;
  qualityLabel?: string;
  isrc?: string;
  popularity?: number;
  releaseDate?: string;
  genres?: string[];
  explicit?: boolean;
  versionTag?: TrackVersionTag;
  extra?: Record<string, string | number | boolean | undefined>;
}

export interface CanonicalTrack {
  canonicalId: string;
  title: string;
  artists: string[];
  album?: string;
  coverUrl?: string;
  durationMs?: number;
  isrc?: string;
  versionTag?: TrackVersionTag;
  primarySource: ProviderId;
  sources: SourceVariant[];
}

export interface LyricLine {
  timeMs?: number;
  text: string;
  translation?: string;
  romaji?: string;
}

export interface LyricBundle {
  id: string;
  provider: ProviderId;
  providerLabel: string;
  sourceTrackId: string;
  synced: boolean;
  offsetMs: number;
  hasTranslation: boolean;
  hasRomaji: boolean;
  language?: string;
  lines: LyricLine[];
  rawOriginal?: string;
  rawTranslation?: string;
  rawRomaji?: string;
}

export interface TrackComment {
  id: string;
  provider: ProviderId;
  author: string;
  avatarUrl?: string;
  content: string;
  likedCount: number;
  createdAt?: string;
  location?: string;
  isHot?: boolean;
}

export interface TrackCredit {
  role: string;
  name: string;
  provider: ProviderId;
}

export interface TrackDossier {
  canonicalId: string;
  track: CanonicalTrack;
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
  genres: string[];
  tags: string[];
  intro?: string;
  wikiSummary?: string;
  credits: TrackCredit[];
  lyrics: LyricBundle[];
  comments: TrackComment[];
  providerStatus: Record<
    string,
    {
      ok: boolean;
      ms?: number;
      error?: string;
      contributed?: string[];
    }
  >;
  fetchedAt: string;
}

export interface ProviderSearchStatus {
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
  hasMore?: boolean;
  nextCursor?: string;
}

export interface UnifiedSearchResponse {
  query: string;
  tracks: CanonicalTrack[];
  rawVariantsCount: number;
  providerStatus: Record<string, ProviderSearchStatus>;
  elapsedMs: number;
  page: number;
  hasMore: boolean;
  nextCursors?: Record<string, string>;
  fromCache?: boolean;
  pendingProviders?: ProviderId[];
  topMatchId?: string;
  resolvedUrl?: string;
}

export interface SearchSuggestItem {
  text: string;
  subtitle?: string;
  kind: 'history' | 'local' | 'track' | 'artist' | 'query';
  provider?: ProviderId;
  coverUrl?: string;
  track?: CanonicalTrack;
}

export interface SearchSuggestResponse {
  query: string;
  items: SearchSuggestItem[];
}

export interface SearchArtistResult {
  id: string;
  name: string;
  provider: ProviderId;
  coverUrl?: string;
  subtitle?: string;
  externalUrl?: string;
}

export interface SearchAlbumResult {
  id: string;
  title: string;
  artists: string[];
  provider: ProviderId;
  coverUrl?: string;
  releaseDate?: string;
  trackCount?: number;
  externalUrl?: string;
}

export interface SearchPlaylistResult {
  id: string;
  title: string;
  creator?: string;
  provider: ProviderId;
  coverUrl?: string;
  trackCount?: number;
  externalUrl?: string;
}

export interface SearchEntityResponse {
  query: string;
  type: Exclude<SearchEntityType, 'track'>;
  artists?: SearchArtistResult[];
  albums?: SearchAlbumResult[];
  playlists?: SearchPlaylistResult[];
  providerStatus: Record<string, ProviderSearchStatus>;
  elapsedMs: number;
}

export interface SearchEntityTracksResponse {
  type: Exclude<SearchEntityType, 'track'>;
  provider: ProviderId;
  id: string;
  title: string;
  subtitle?: string;
  coverUrl?: string;
  tracks: CanonicalTrack[];
}

export interface ResolveLinkResponse {
  ok: boolean;
  kind: 'track' | 'album' | 'playlist';
  provider: ProviderId;
  title: string;
  tracks: CanonicalTrack[];
  sourceUrl: string;
  error?: string;
}

export type SearchStreamEvent =
  | { type: 'init'; query: string; providers: ProviderId[] }
  | {
      type: 'partial';
      response: UnifiedSearchResponse;
      completedProvider: ProviderId;
      pendingProviders: ProviderId[];
    }
  | { type: 'done'; response: UnifiedSearchResponse }
  | { type: 'error'; message: string };

export type QQPersonalFeed = 'daily' | 'radio';

export interface RecommendationShelf {
  id: string;
  title: string;
  subtitle?: string;
  category?: 'authority' | 'platform';
  provider: ProviderId | 'mixed';
  tracks: CanonicalTrack[];
}

export interface RecommendationsResponse {
  shelves: RecommendationShelf[];
  providerStatus: Record<string, ProviderSearchStatus>;
  fetchedAt: string;
}

export interface RadioSeed {
  title: string;
  artists: string[];
  canonicalId?: string;
  provider?: ProviderId;
  providerTrackId?: string;
}

export type RadioMode = 'seed' | 'style' | 'taste';

export interface RadioFeedRequest {
  source?: ProviderId;
  mode?: RadioMode;
  style?: string;
  channel?: string;
  seedTrack?: RadioSeed;
  excludeIds?: string[];
  cursors?: Record<string, string>;
  limit?: number;
}

export interface RadioSourceMeta {
  id: ProviderId;
  name: string;
  shortName: string;
  mode: 'native' | 'seed' | 'random' | 'cross-source';
  loggedIn?: boolean;
}

export interface RadioFeedTrack {
  track: CanonicalTrack;
  sourceProvider: ProviderId;
  reason?: string;
}

export interface RadioFeedResponse {
  source: ProviderId;
  mode: RadioMode;
  style?: string;
  channel?: string;
  seedLabel?: string;
  tracks: RadioFeedTrack[];
  cursors: Record<string, string>;
  providerStatus: Record<string, ProviderSearchStatus>;
  availableSources: RadioSourceMeta[];
  fetchedAt: string;
}

export interface FallbackResolveRequest {
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  canonicalId?: string;
  versionTag?: TrackVersionTag;
  excludeProviders?: ProviderId[];
  preferFullLengthOnly?: boolean;
}

export interface FallbackResolveResponse {
  variants: SourceVariant[];
  bestVariant?: SourceVariant;
  providerStatus: Record<string, ProviderSearchStatus>;
  elapsedMs: number;
  fromCache?: boolean;
}

export interface CloudPlaylistSummary {
  id: string;
  provider: ProviderId;
  title: string;
  trackCount?: number;
  coverUrl?: string;
  subtitle?: string;
  externalUrl?: string;
}

export interface CloudPlaylistsResponse {
  playlists: CloudPlaylistSummary[];
  providerStatus: Record<string, ProviderSearchStatus>;
  fetchedAt: string;
}

export interface CloudPlaylistTracksResponse {
  playlist: CloudPlaylistSummary;
  tracks: CanonicalTrack[];
  page: number;
  hasMore: boolean;
  nextCursor?: string;
  totalCount?: number;
}

export interface ProviderConfigField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'select' | 'stringList';
  placeholder?: string;
  options?: { value: string; label: string }[];
  helpText?: string;
}

export interface ProviderManifest {
  id: ProviderId;
  name: string;
  shortName: string;
  category: ProviderCategory;
  capabilities: ProviderCapability[];
  requiresConfig: boolean;
  supportsLogin?: boolean;
  defaultEnabled: boolean;
  accentColor: string;
  description: string;
  configSchema: ProviderConfigField[];
}

export interface ProviderPublicState {
  manifest: ProviderManifest;
  enabled: boolean;
  configured: boolean;
  config: Record<string, unknown>;
  account?: {
    loggedIn: boolean;
    hasPersonalRecommendations?: boolean;
    displayName?: string;
    detail?: string;
  };
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
  items?: PlaylistItem[];
}

export interface PlaylistItem {
  id: string;
  playlistId: string;
  canonicalId: string;
  track: CanonicalTrack;
  position: number;
  addedAt: string;
}

export interface PlayHistoryEntry {
  id: number;
  canonicalId: string;
  title: string;
  artists: string[];
  provider: ProviderId;
  coverUrl?: string;
  track: CanonicalTrack;
  playedAt: string;
}

export interface LocalTrackRecord {
  id: string;
  filePath: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  bitrate?: number;
  sampleRate?: number;
  codec?: string;
  hasCover: boolean;
  lrcPath?: string;
  mtimeMs: number;
}

export interface SystemMediaState {
  available: boolean;
  players: string[];
  activePlayer?: string;
  status?: 'Playing' | 'Paused' | 'Stopped' | string;
  title?: string;
  artist?: string;
  album?: string;
  artUrl?: string;
  lengthMs?: number;
  positionMs?: number;
  message?: string;
}

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_AI_MODEL = 'deepseek-flash';
export const AI_MODEL_LABELS = {
  'deepseek-flash': 'DeepSeek Flash',
  'deepseek-v4-pro': 'DeepSeek V4 Pro',
} as const;

export type AiChatBackend = 'gemini-api' | 'openai-compat' | 'agy-cli';

export type GeminiThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';

export type AiChatIntent =
  | 'chat'
  | 'recommend'
  | 'play_now'
  | 'play_next'
  | 'add_to_queue'
  | 'play_chart'
  | 'explain_current'
  | 'create_playlist';

export interface AiGateway {
  backend: AiChatBackend;
  model: string;
  baseUrl: string;
}

export interface AiChatConfigPublic extends AiGateway {
  savedGateways?: (AiGateway & { hasApiKey: boolean })[];
  thinkingLevel: GeminiThinkingLevel;
  personaStyle: string;
  hasApiKey: boolean;
  apiKeyMasked?: string;
  configured: boolean;
  source: 'db' | 'env' | 'cli' | 'none';
}

export interface AiChatConfigUpdate {
  backend?: AiChatBackend;
  model?: string;
  baseUrl?: string;
  thinkingLevel?: GeminiThinkingLevel;
  personaStyle?: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

export interface AiChatHistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiChatClientContext {
  activeTrack?: CanonicalTrack | null;
  isPlaying?: boolean;
  lyricsSnippet?: string;
  preferredProviders?: ProviderId[];
}

export interface AiChatRequest {
  message: string;
  history?: AiChatHistoryMessage[];
  context?: AiChatClientContext;
  thinkingLevel?: GeminiThinkingLevel;
}

export interface AiChatActionDirective {
  type: 'play_now' | 'play_next' | 'add_to_queue' | 'suggest_playlist';
  autoExecute: boolean;
  playlistName?: string;
}

export interface MusicSkill {
  name: string;
  description: string;
  instructions: string;
}

export interface AiChatResponse {
  skillsUsed?: string[];
  reply: string;
  intent: AiChatIntent;
  tracks: CanonicalTrack[];
  action?: AiChatActionDirective;
  followUps: string[];
  model: string;
  backend: AiChatBackend;
  elapsedMs: number;
}

export interface AiChatTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  backend: AiChatBackend;
  message: string;
}
