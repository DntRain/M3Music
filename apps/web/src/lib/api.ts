import { tr } from './i18n';
import type {
  AiChatConfigPublic,
  AiChatConfigUpdate,
  AiChatRequest,
  AiChatResponse,
  AiChatTestResult,
  MusicSkill,
  CanonicalTrack,
  CloudPlaylistsResponse,
  CloudPlaylistTracksResponse,
  FallbackResolveRequest,
  FallbackResolveResponse,
  LocalTrackRecord,
  PlayHistoryEntry,
  Playlist,
  PlaylistItem,
  ProviderId,
  ProviderPublicState,
  QQPersonalFeed,
  RadioFeedRequest,
  RadioFeedResponse,
  RadioSourceMeta,
  RecommendationsResponse,
  ResolveLinkResponse,
  SearchEntityResponse,
  SearchEntityTracksResponse,
  SearchStreamEvent,
  SearchSuggestResponse,
  SourceVariant,
  SystemMediaState,
  TrackDossier,
  UnifiedSearchResponse,
} from '@m3/shared';

export interface DesktopWindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface DesktopPrefs {
  closeToTray: boolean;
  glassSidebar: boolean;
  startHidden: boolean;
  bounds?: DesktopWindowBounds | null;
}

export interface DesktopPlaybackState {
  trackId?: string;
  title: string;
  artist: string;
  album: string;
  artUrl?: string;
  provider: string;
  isPlaying: boolean;
  positionMs?: number;
  durationMs?: number;
  playMode?: 'order' | 'repeat-all' | 'repeat-one' | 'shuffle';
  volume?: number;
  canGoNext?: boolean;
  canGoPrevious?: boolean;
}

export type DesktopPlayerCommand =
  | 'play'
  | 'pause'
  | 'toggle-play'
  | 'stop'
  | 'next'
  | 'prev'
  | 'toggle-mute'
  | 'open-palette'
  | 'open-settings'
  | { type: 'seek-to'; positionMs: number }
  | { type: 'seek-by'; offsetMs: number }
  | { type: 'set-volume'; volume: number }
  | { type: 'set-play-mode'; mode: 'order' | 'repeat-all' | 'repeat-one' | 'shuffle' };

export interface DesktopWindowState {
  maximized: boolean;
  focused: boolean;
}

declare global {
  interface Window {
    m3Desktop?: {
      isElectron?: boolean;
      platform?: string;
      glassCapable?: boolean;
      customWindowControls?: boolean;
      setLanguage?: (language: 'zh-CN' | 'en-US') => void;
      setTheme?: (theme: 'dark' | 'light') => void;
      getDesktopPrefs?: () => Promise<DesktopPrefs>;
      updateDesktopPrefs?: (
        patch: Partial<Pick<DesktopPrefs, 'closeToTray' | 'glassSidebar' | 'startHidden'>>,
      ) => Promise<DesktopPrefs>;
      windowControl?: (
        action:
          | 'minimize'
          | 'toggle-maximize'
          | 'close'
          | 'hide-to-tray'
          | 'quit',
      ) => Promise<void>;
      reportPlaybackState?: (state: DesktopPlaybackState) => void;
      setMprisEnabled?: (enabled: boolean) => void;
      onPlayerCommand?: (cb: (cmd: DesktopPlayerCommand) => void) => () => void;
      onWindowState?: (cb: (state: DesktopWindowState) => void) => () => void;
      onDesktopPrefsChanged?: (cb: (prefs: DesktopPrefs) => void) => () => void;
      openLoginWindow?: (provider: ProviderId) => Promise<{
        ok: boolean;
        cancelled?: boolean;
        error?: string;
        credentials?: Record<string, string>;
      }>;
      pickLocalFolders?: () => Promise<{
        canceled: boolean;
        paths: string[];
      }>;
      openExternalLogin?: (provider: ProviderId) => Promise<{
        ok: boolean;
        url?: string;
        error?: string;
      }>;
      openExternalUrl?: (url: string) => Promise<{
        ok: boolean;
        error?: string;
      }>;
      syncYouTubeCookies?: (cookieHeader: string) => Promise<{ ok: boolean }>;
      clearLoginSession?: (provider: ProviderId) => Promise<{ ok: boolean }>;
    };
  }
}

export const PROVIDER_LOGIN_URL: Partial<Record<ProviderId, string>> = {
  qqmusic: 'https://y.qq.com/',
  bilibili: 'https://passport.bilibili.com/login',
  ytmusic: 'https://music.youtube.com/',
  apple: 'https://music.apple.com/',
};

export const PROVIDER_UI_META: Record<
  ProviderId,
  { short: string; name: string; color: string; bg: string }
> = {
  qqmusic: {
    short: 'QQ',
    name: 'QQ Music',
    color: '#22c55e',
    bg: 'rgba(34, 197, 94, 0.14)',
  },
  netease: {
    short: 'NCM',
    name: 'NetEase',
    color: '#fb7185',
    bg: 'rgba(225, 29, 72, 0.16)',
  },
  bilibili: {
    short: 'Bili',
    name: 'Bilibili',
    color: '#f472b6',
    bg: 'rgba(244, 114, 182, 0.15)',
  },
  ytmusic: {
    short: 'YT',
    name: 'YouTube Music',
    color: '#ef4444',
    bg: 'rgba(239, 68, 68, 0.15)',
  },
  apple: {
    short: 'AM',
    name: 'Apple Music',
    color: '#f43f5e',
    bg: 'rgba(244, 63, 94, 0.15)',
  },
  deezer: {
    short: 'DZ',
    name: 'Deezer',
    color: '#a855f7',
    bg: 'rgba(168, 85, 247, 0.15)',
  },
  spotify: {
    short: 'SP',
    name: 'Spotify',
    color: '#1db954',
    bg: 'rgba(29, 185, 84, 0.15)',
  },
  local: {
    short: 'Local',
    name: 'Local',
    color: '#10b981',
    bg: 'rgba(16, 185, 129, 0.15)',
  },
  subsonic: {
    short: 'Sub',
    name: 'Subsonic',
    color: '#3b82f6',
    bg: 'rgba(59, 130, 246, 0.15)',
  },
  lrclib: {
    short: 'LRCLIB',
    name: 'LRCLIB',
    color: '#06b6d4',
    bg: 'rgba(6, 182, 212, 0.15)',
  },
  musicbrainz: {
    short: 'MB',
    name: 'MusicBrainz',
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.15)',
  },
  lastfm: {
    short: 'Last.fm',
    name: 'Last.fm',
    color: '#dc2626',
    bg: 'rgba(220, 38, 38, 0.15)',
  },
};

export function proxyImageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('/api/') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  return `/api/proxy/image?url=${encodeURIComponent(url)}`;
}

export function formatDuration(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '--:--';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function playbackBadgeLabel(variant: SourceVariant): string {
  switch (variant.playbackKind) {
    case 'external':
      return tr('外部打开');
    case 'preview':
      return tr('试听');
    case 'local':
      return variant.qualityLabel || tr('本地');
    case 'musickit':
      return tr('需授权');
    case 'youtube':
      return tr('视频');
    case 'direct':
      return variant.qualityLabel || tr('音频');
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(
      errBody.error || errBody.message || `Request failed (${res.status})`,
    );
  }
  return res.json() as Promise<T>;
}

export const api = {
  getProviders: () =>
    apiFetch<{ providers: ProviderPublicState[] }>('/api/providers'),

  updateProviderConfig: (
    id: ProviderId,
    enabled: boolean,
    config: Record<string, unknown>,
  ) =>
    apiFetch<{ provider: ProviderPublicState }>(`/api/providers/${id}/config`, {
      method: 'PUT',
      body: JSON.stringify({ enabled, config }),
    }),

  testProvider: (id: ProviderId) =>
    apiFetch<{ ok: boolean; message: string }>(`/api/providers/${id}/test`, {
      method: 'POST',
    }),

  saveProviderAuth: (
    id: ProviderId,
    payload: { credentials?: Record<string, string>; rawInput?: string },
  ) =>
    apiFetch<{
      provider: ProviderPublicState;
      account?: { loggedIn: boolean; displayName?: string; detail?: string };
      syncedCookie?: string;
    }>(`/api/providers/${id}/auth`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logoutProvider: (id: ProviderId) =>
    apiFetch<{ provider: ProviderPublicState }>(`/api/providers/${id}/auth`, {
      method: 'DELETE',
    }),

  createBilibiliQr: () =>
    apiFetch<{ url: string; qrcodeKey: string; qrDataUrl: string }>(
      '/api/auth/bilibili/qrcode',
    ),

  pollBilibiliQr: (key: string) =>
    apiFetch<{
      status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
      message?: string;
      provider?: ProviderPublicState;
      account?: { loggedIn: boolean; displayName?: string; detail?: string };
    }>(`/api/auth/bilibili/qrcode/poll?key=${encodeURIComponent(key)}`),

  startYtOAuth: (payload?: { clientId?: string; clientSecret?: string }) =>
    apiFetch<{ authUrl: string; state: string }>(
      '/api/auth/ytmusic/oauth/start',
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      },
    ),

  pollYtOAuth: (state: string) =>
    apiFetch<{
      status: 'pending' | 'done' | 'error' | 'unknown';
      error?: string;
      provider?: ProviderPublicState;
      account?: { loggedIn: boolean; displayName?: string; detail?: string };
    }>(`/api/auth/ytmusic/oauth/status?state=${encodeURIComponent(state)}`),

  getAppleMusicKitConfig: () =>
    apiFetch<{
      configured: boolean;
      developerToken?: string;
      mediaUserToken?: string;
      storefront?: string;
    }>('/api/auth/apple/musickit-config'),

  search: (
    q: string,
    providers?: ProviderId[],
    limit = 25,
    page = 1,
    cursors?: Record<string, string>,
    opts: { refresh?: boolean; signal?: AbortSignal } = {},
  ) => {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (page > 1) {
      params.set('page', String(page));
    }
    if (providers && providers.length > 0) {
      params.set('providers', providers.join(','));
    }
    if (cursors && Object.keys(cursors).length > 0) {
      params.set('cursors', JSON.stringify(cursors));
    }
    if (opts.refresh) {
      params.set('refresh', '1');
    }
    return apiFetch<UnifiedSearchResponse>(`/api/search?${params.toString()}`, {
      signal: opts.signal,
    });
  },

  searchStream: async (
    options: {
      q: string;
      providers?: ProviderId[];
      limit?: number;
      page?: number;
      refresh?: boolean;
    },
    onEvent: (event: SearchStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<UnifiedSearchResponse | null> => {
    const params = new URLSearchParams({
      q: options.q,
      limit: String(options.limit ?? 25),
    });
    if (options.page && options.page > 1) {
      params.set('page', String(options.page));
    }
    if (options.providers && options.providers.length > 0) {
      params.set('providers', options.providers.join(','));
    }
    if (options.refresh) {
      params.set('refresh', '1');
    }

    const res = await fetch(`/api/search/stream?${params.toString()}`, {
      headers: { Accept: 'text/event-stream' },
      signal,
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(
        errBody.error || errBody.message || `Request failed (${res.status})`,
      );
    }
    if (!res.body) return null;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let latest: UnifiedSearchResponse | null = null;
    let finalRes: UnifiedSearchResponse | null = null;

    const handleFrame = (rawFrame: string) => {
      const dataLines = rawFrame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart());
      if (dataLines.length === 0) return;
      const jsonText = dataLines.join('\n').trim();
      if (!jsonText) return;
      try {
        const ev = JSON.parse(jsonText) as SearchStreamEvent;
        onEvent(ev);
        if (ev.type === 'partial') latest = ev.response;
        else if (ev.type === 'done') finalRes = ev.response;
        else if (ev.type === 'error') throw new Error(ev.message);
      } catch (err) {
        if (err instanceof Error && err.message && !(err instanceof SyntaxError)) {
          throw err;
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (frame.trim()) handleFrame(frame);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const frame of buffer.split(/\r?\n\r?\n/)) {
        if (frame.trim()) handleFrame(frame);
      }
    }

    return finalRes ?? latest;
  },

  searchSuggest: (
    q: string,
    providers?: ProviderId[],
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ q });
    if (providers && providers.length > 0) {
      params.set('providers', providers.join(','));
    }
    return apiFetch<SearchSuggestResponse>(
      `/api/search/suggest?${params.toString()}`,
      { signal },
    );
  },

  resolveLink: async (
    url: string,
    signal?: AbortSignal,
  ): Promise<ResolveLinkResponse> => {
    const res = await fetch('/api/search/resolve-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal,
    });
    const data = (await res.json().catch(() => null)) as ResolveLinkResponse | null;
    if (data && typeof data.ok === 'boolean') {
      return data;
    }
    throw new Error(`Request failed (${res.status})`);
  },

  searchEntities: (
    q: string,
    type: 'artist' | 'album' | 'playlist',
    providers?: ProviderId[],
    refresh = false,
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ q, type });
    if (providers && providers.length > 0) {
      params.set('providers', providers.join(','));
    }
    if (refresh) params.set('refresh', '1');
    return apiFetch<SearchEntityResponse>(
      `/api/search/entities?${params.toString()}`,
      { signal },
    );
  },

  getSearchEntityTracks: (
    provider: ProviderId,
    type: 'artist' | 'album' | 'playlist',
    id: string,
    title?: string,
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ provider, type, id });
    if (title) params.set('title', title);
    return apiFetch<SearchEntityTracksResponse>(
      `/api/search/entity-tracks?${params.toString()}`,
      { signal },
    );
  },

  getQQPersonalTracks: (kind: QQPersonalFeed, refresh: boolean, signal: AbortSignal) =>
    apiFetch<{ tracks: CanonicalTrack[] }>(
      `/api/recommendations/qqmusic/${kind}${refresh ? '?refresh=1' : ''}`,
      { signal },
    ),

  getRecommendations: (providers?: ProviderId[], refresh = false) => {
    const params = new URLSearchParams();
    if (providers && providers.length > 0) {
      params.set('providers', providers.join(','));
    }
    if (refresh) {
      params.set('refresh', '1');
    }
    const qs = params.toString();
    return apiFetch<RecommendationsResponse>(
      qs ? `/api/recommendations?${qs}` : '/api/recommendations',
    );
  },

  listCloudPlaylists: (providers?: ProviderId[], refresh = false) => {
    const params = new URLSearchParams();
    if (providers && providers.length > 0) {
      params.set('providers', providers.join(','));
    }
    if (refresh) {
      params.set('refresh', '1');
    }
    const qs = params.toString();
    return apiFetch<CloudPlaylistsResponse>(
      qs ? `/api/cloud-playlists?${qs}` : '/api/cloud-playlists',
    );
  },

  getCloudPlaylistTracks: (
    provider: ProviderId,
    playlistId: string,
    opts: { page?: number; limit?: number; cursor?: string; title?: string } = {},
  ) => {
    const params = new URLSearchParams();
    if (opts.page && opts.page > 1) params.set('page', String(opts.page));
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.cursor) params.set('cursor', opts.cursor);
    if (opts.title) params.set('title', opts.title);
    const qs = params.toString();
    return apiFetch<CloudPlaylistTracksResponse>(
      `/api/cloud-playlists/${encodeURIComponent(provider)}/${encodeURIComponent(playlistId)}/tracks${qs ? `?${qs}` : ''}`,
    );
  },

  getDossier: (
    track: CanonicalTrack,
    refresh = false,
    enrichMode: 'all' | 'source-only' = 'all',
  ) =>
    apiFetch<TrackDossier>('/api/dossier', {
      method: 'POST',
      body: JSON.stringify({ track, refresh, enrichMode }),
    }),

  listSavedTracks: () =>
    apiFetch<{ items: Array<{ track: CanonicalTrack; savedAt: string }> }>(
      '/api/library/saved',
    ),

  saveTrack: (track: CanonicalTrack) =>
    apiFetch<{ track: CanonicalTrack; savedAt: string }>('/api/library/saved', {
      method: 'POST',
      body: JSON.stringify({ track }),
    }),

  deleteSavedTrack: (canonicalId: string) =>
    apiFetch<{ deleted: boolean }>(
      `/api/library/saved/${encodeURIComponent(canonicalId)}`,
      { method: 'DELETE' },
    ),

  listPlaylists: (includeItems = true) =>
    apiFetch<{ playlists: Playlist[] }>(
      `/api/playlists?includeItems=${includeItems ? '1' : '0'}`,
    ),

  createPlaylist: (name: string, description = '') =>
    apiFetch<{ playlist: Playlist }>('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),

  updatePlaylist: (id: string, patch: { name?: string; description?: string }) =>
    apiFetch<{ playlist: Playlist }>(`/api/playlists/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deletePlaylist: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/playlists/${id}`, {
      method: 'DELETE',
    }),

  addPlaylistItem: (playlistId: string, track: CanonicalTrack) =>
    apiFetch<{ item: PlaylistItem }>(`/api/playlists/${playlistId}/items`, {
      method: 'POST',
      body: JSON.stringify({ track }),
    }),

  addPlaylistItemsBatch: async (playlistId: string, tracks: CanonicalTrack[]) => {
    let totalAdded = 0;
    let lastPlaylist: Playlist | undefined;
    for (let i = 0; i < tracks.length; i += 500) {
      const chunk = tracks.slice(i, i + 500);
      const res = await apiFetch<{ added: number; playlist: Playlist }>(
        `/api/playlists/${playlistId}/items/batch`,
        {
          method: 'POST',
          body: JSON.stringify({ tracks: chunk }),
        },
      );
      totalAdded += res.added;
      lastPlaylist = res.playlist;
    }
    return { added: totalAdded, playlist: lastPlaylist };
  },

  removePlaylistItem: (playlistId: string, itemId: string) =>
    apiFetch<{ removed: boolean }>(
      `/api/playlists/${playlistId}/items/${itemId}`,
      { method: 'DELETE' },
    ),

  listHistory: (limit = 50) =>
    apiFetch<{ items: PlayHistoryEntry[] }>(`/api/history?limit=${limit}`),

  recordHistory: (track: CanonicalTrack, provider: ProviderId) =>
    apiFetch<{ entry: PlayHistoryEntry }>('/api/history', {
      method: 'POST',
      body: JSON.stringify({ track, provider }),
    }),

  scanLocal: (folders?: string[]) =>
    apiFetch<{
      folders: string[];
      accessibleFolders?: string[];
      missingFolders?: Array<{ path: string; reason: string }>;
      scanned: number;
      addedOrUpdated: number;
      removed: number;
    }>('/api/local/scan', {
      method: 'POST',
      body: JSON.stringify(folders ? { folders } : {}),
    }),

  listLocalTracks: (q?: string) =>
    apiFetch<{ tracks: LocalTrackRecord[]; variants: SourceVariant[] }>(
      `/api/local/tracks${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),

  getBridgeStatus: () => apiFetch<SystemMediaState>('/api/bridge/status'),

  controlBridge: (action: 'play-pause' | 'next' | 'previous', player?: string) =>
    apiFetch<SystemMediaState>('/api/bridge/control', {
      method: 'POST',
      body: JSON.stringify({ action, player }),
    }),

  listSkills: () => apiFetch<MusicSkill[]>('/api/ai/skills'),
  installSkill: (markdown: string) =>
    apiFetch<MusicSkill[]>('/api/ai/skills', { method: 'POST', body: JSON.stringify({ markdown }) }),
  removeSkill: (name: string) =>
    apiFetch<MusicSkill[]>('/api/ai/skills/' + encodeURIComponent(name), { method: 'DELETE' }),

  getAiConfig: () => apiFetch<AiChatConfigPublic>('/api/ai/config'),

  updateAiConfig: (patch: AiChatConfigUpdate) =>
    apiFetch<AiChatConfigPublic>('/api/ai/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  testAiConnection: () =>
    apiFetch<AiChatTestResult>('/api/ai/test', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  sendAiChat: (payload: AiChatRequest, signal?: AbortSignal) =>
    apiFetch<AiChatResponse>('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),

  getSkyWeather: (refresh = false) =>
    apiFetch<import('./sky').SkyWeatherSnapshot>(
      `/api/sky/weather${refresh ? '?refresh=1' : ''}`,
    ),

  getRadioSources: () =>
    apiFetch<{ sources: RadioSourceMeta[] }>('/api/radio/sources'),

  getRadioFeed: (payload: RadioFeedRequest = {}, signal?: AbortSignal) =>
    apiFetch<RadioFeedResponse>('/api/radio/feed', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),

  dislikeRadioTrack: (track: {
    canonicalId: string;
    title?: string;
    artists?: string[];
  }) =>
    apiFetch<{ ok: boolean }>('/api/radio/dislike', {
      method: 'POST',
      body: JSON.stringify(track),
    }),

  clearRadioDislikes: () =>
    apiFetch<{ ok: boolean }>('/api/radio/dislikes', {
      method: 'DELETE',
    }),

  resolveFallbackSources: (
    payload: FallbackResolveRequest,
    signal?: AbortSignal,
  ) =>
    apiFetch<FallbackResolveResponse>('/api/tracks/resolve-fallback', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
};
