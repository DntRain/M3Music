import { tr, useLanguage } from './lib/i18n';
import {
  Activity,
  Suspense,
  ViewTransition,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  detectMusicUrl,
  mergeSearchPages,
  type AiChatConfigPublic,
  type CanonicalTrack,
  type CloudPlaylistSummary,
  type CloudPlaylistsResponse,
  type GeminiThinkingLevel,
  type LocalTrackRecord,
  type PlayHistoryEntry,
  type Playlist,
  type ProviderId,
  type ProviderPublicState,
  type RadioSeed,
  type RecommendationsResponse,
  type SourceVariant,
  type TrackDossier,
  type UnifiedSearchResponse,
} from '@m3/shared';
import { HarkSkyCanvas } from './components/HarkSkyCanvas';
import { TrackDetailsDialog, type TrackCardProps } from './components/TrackCard';
import { PlayerDock } from './components/PlayerDock';
import { SearchWorkspace } from './components/SearchWorkspace';
import type { SettingsTab } from './components/SettingsModal';
import type { SidebarSectionsProps } from './components/SidebarSections';
import { Sidebar, type NavTab } from './components/Sidebar';
import {
  SidebarHubView,
  type TopCapsuleMode,
} from './components/SidebarHubView';
import type {
  ChatMessageRecord,
  SearchSession,
  SourceSelection,
} from './components/SourceModelPicker';
import { WindowControls } from './components/WindowControls';
import { PlayerProvider, usePlayer } from './contexts/PlayerContext';
import { api, type DesktopPrefs } from './lib/api';

// On-demand lazy chunks to keep cold-start bundle slim & fast
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({
    default: m.CommandPalette,
  })),
);
const HistoryView = lazy(() =>
  import('./components/HistoryView').then((m) => ({
    default: m.HistoryView,
  })),
);
const LibraryView = lazy(() =>
  import('./components/LibraryView').then((m) => ({
    default: m.LibraryView,
  })),
);
const NowPlayingOverlay = lazy(() =>
  import('./components/NowPlayingOverlay').then((m) => ({
    default: m.NowPlayingOverlay,
  })),
);
const PlaylistsView = lazy(() =>
  import('./components/PlaylistsView').then((m) => ({
    default: m.PlaylistsView,
  })),
);
const RadioView = lazy(() =>
  import('./components/RadioView').then((m) => ({
    default: m.RadioView,
  })),
);
const RecommendView = lazy(() =>
  import('./components/RecommendView').then((m) => ({
    default: m.RecommendView,
  })),
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  })),
);
import {
  getCurrentLocalHour,
  getExpectedThemeForHour,
  loadSkySettings,
  saveSkySettings,
  type SkySettings,
  type SkyWeatherSnapshot,
} from './lib/sky';

const DEFAULT_SIDEBAR_WIDTH = 288;

const DEFAULT_SELECTION: SourceSelection = {
  mode: 'single',
  providers: ['ytmusic'],
};

function loadNumericStorage(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) {
      return raw;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function loadInitialSelection(): SourceSelection {
  try {
    const raw = localStorage.getItem('m3-source-selection');
    if (raw) {
      const parsed = JSON.parse(raw) as SourceSelection;
      if (
        (parsed.mode === 'single' || parsed.mode === 'multi') &&
        Array.isArray(parsed.providers) &&
        parsed.providers.length > 0
      ) {
        return parsed;
      }
    }
  } catch {
    // ignore malformed storage
  }
  return DEFAULT_SELECTION;
}

function loadInitialSessions(): SearchSession[] {
  try {
    const raw = localStorage.getItem('m3-search-sessions');
    if (raw) {
      const parsed = JSON.parse(raw) as SearchSession[];
      if (Array.isArray(parsed)) return parsed.slice(0, 20);
    }
  } catch {
    // ignore malformed storage
  }
  return [];
}

function WorkspacePane({ tab, children }: { tab: NavTab; children: React.ReactNode }) {
  return (
    <ViewTransition name="aoko-workspace">
      <main
        data-page={tab}
        className="relative col-start-2 z-10 flex-1 min-w-0 flex flex-col min-h-0 m3-canvas-pane"
      >
        {children}
      </main>
    </ViewTransition>
  );
}

function Workbench() {
  const language = useLanguage();
  useEffect(() => {
    document.documentElement.lang = language;
    window.m3Desktop?.setLanguage?.(language);
  }, [language]);

  const {
    activeTrack,
    isPlaying,
    updateActiveTrack,
    playTrack,
    playNextTrack,
    enqueueTrack,
    togglePlay,
    seekBy,
    nextTrack,
    prevTrack,
    toggleMute,
  } = usePlayer();

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('m3-theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [skySettings, setSkySettings] = useState<SkySettings>(loadSkySettings);
  const [skyWeather, setSkyWeather] = useState<SkyWeatherSnapshot | null>(null);
  const [skyWebglActive, setSkyWebglActive] = useState(false);

  const handleUpdateSkySettings = useCallback((patch: Partial<SkySettings>) => {
    setSkySettings((prev) => {
      const next = { ...prev, ...patch };
      saveSkySettings(next);
      return next;
    });
  }, []);

  const refreshSkyWeather = useCallback(async (force = false) => {
    try {
      const snap = await api.getSkyWeather(force);
      setSkyWeather(snap);
    } catch {
      // silent offline fallback
    }
  }, []);

  useEffect(() => {
    if (!skySettings.enabled || !skySettings.weatherSync) return;
    void refreshSkyWeather(false);
    const timer = window.setInterval(
      () => void refreshSkyWeather(false),
      20 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [skySettings.enabled, skySettings.weatherSync, refreshSkyWeather]);

  useEffect(() => {
    if (!skySettings.enabled || !skySettings.autoTheme) return;
    const syncAutoTheme = () => {
      const expected = getExpectedThemeForHour(
        getCurrentLocalHour(),
        skyWeather?.sunriseHour,
        skyWeather?.sunsetHour,
      );
      setTheme((prev) => (prev === expected ? prev : expected));
    };
    syncAutoTheme();
    const timer = window.setInterval(syncAutoTheme, 60_000);
    return () => window.clearInterval(timer);
  }, [
    skySettings.enabled,
    skySettings.autoTheme,
    skyWeather?.sunriseHour,
    skyWeather?.sunsetHour,
  ]);
  const [desktopPrefs, setDesktopPrefs] = useState<DesktopPrefs>(() => ({
    closeToTray: true,
    glassSidebar: false,
    startHidden: false,
  }));
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [windowFocused, setWindowFocused] = useState(true);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    return localStorage.getItem('m3-sidebar-open') !== 'false';
  });
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 960px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 960px)');
    const sync = () => setIsCompactViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const [sidebarWidth] = useState<number>(() =>
    loadNumericStorage('m3-sidebar-width', DEFAULT_SIDEBAR_WIDTH, DEFAULT_SIDEBAR_WIDTH, 380),
  );

  const [sourceSelection, setSourceSelection] = useState<SourceSelection>(
    loadInitialSelection,
  );
  const [enrichMode, setEnrichMode] = useState<'all' | 'source-only'>(() => {
    return localStorage.getItem('m3-enrich-mode') === 'source-only'
      ? 'source-only'
      : 'all';
  });
  const [sessions, setSessions] = useState<SearchSession[]>(
    loadInitialSessions,
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('discover');
  const [radioSource, setRadioSource] = useState<ProviderId>(() => {
    try {
      const saved = localStorage.getItem('m3-radio-source') as ProviderId | null;
      return saved || 'netease';
    } catch {
      return 'netease';
    }
  });
  const handleChangeRadioSource = useCallback((next: ProviderId) => {
    setRadioSource(next);
    try {
      localStorage.setItem('m3-radio-source', next);
    } catch {
      // ignore
    }
  }, []);
  const [incomingRadioSeed, setIncomingRadioSeed] = useState<RadioSeed | null>(
    null,
  );

  const handleStartRadioFromTrack = useCallback((track: CanonicalTrack) => {
    const primary =
      track.sources.find((s) => s.provider === track.primarySource) ??
      track.sources[0];
    setIncomingRadioSeed({
      title: track.title,
      artists: track.artists,
      canonicalId: track.canonicalId,
      provider: primary?.provider ?? track.primarySource,
      providerTrackId: primary?.providerTrackId,
    });
    setActiveTab('radio');
  }, []);

  // When widening back above 960px while on the compact "主页" hub tab,
  // smoothly return to desktop split mode with the sidebar restored.
  useEffect(() => {
    if (!isCompactViewport && activeTab === 'hub') {
      setActiveTab('discover');
      setSidebarOpen(true);
    }
  }, [isCompactViewport, activeTab]);

  const handleSelectTopMode = useCallback((mode: TopCapsuleMode) => {
    if (mode === 'hub') {
      setActiveTab('hub');
    } else {
      setActiveTab('discover');
      setSessionMode(mode);
    }
  }, []);
  const [librarySubTab, setLibrarySubTab] = useState<'saved' | 'local'>('saved');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('');
  const [playlistMode, setPlaylistMode] = useState<'local' | 'cloud'>('local');
  const [playlistsOpen, setPlaylistsOpen] = useState(false);
  const [selectedCloud, setSelectedCloud] = useState<CloudPlaylistSummary | null>(null);
  const [cloudPlaylists, setCloudPlaylists] =
    useState<CloudPlaylistsResponse | null>(null);
  const [cloudPlaylistsLoading, setCloudPlaylistsLoading] = useState(false);
  const [cloudPlaylistsError, setCloudPlaylistsError] = useState<string | null>(
    null,
  );
  const [detailsTrack, setDetailsTrack] = useState<CanonicalTrack | null>(null);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);

  const [providers, setProviders] = useState<ProviderPublicState[]>([]);
  const [savedTracks, setSavedTracks] = useState<
    Array<{ track: CanonicalTrack; savedAt: string }>
  >([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [history, setHistory] = useState<PlayHistoryEntry[]>([]);
  const [localTracks, setLocalTracks] = useState<LocalTrackRecord[]>([]);
  const [localVariants, setLocalVariants] = useState<SourceVariant[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  // Search & Chat workspace state (Chat default)
  const [sessionMode, setSessionMode] = useState<'search' | 'chat'>('chat');
  const [query, setQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [pendingSearchProviders, setPendingSearchProviders] = useState<
    ProviderId[]
  >([]);
  const [searchFocusTrigger, setSearchFocusTrigger] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResult, setSearchResult] =
    useState<UnifiedSearchResponse | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchReqIdRef = useRef(0);

  const [aiConfig, setAiConfig] = useState<AiChatConfigPublic | null>(null);
  // Compact windows leave the chat workspace to open settings from Home.
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatThinkingLevel, setChatThinkingLevel] =
    useState<GeminiThinkingLevel>('medium');
  const [includeNowPlayingContext, setIncludeNowPlayingContext] =
    useState(true);
  const chatMessagesRef = useRef<ChatMessageRecord[]>([]);
  chatMessagesRef.current = chatMessages;
  const chatAbortRef = useRef<AbortController | null>(null);

  // Recommendations state
  const [recommendations, setRecommendations] =
    useState<RecommendationsResponse | null>(null);
  const [recommendLoading, setRecommendLoading] = useState(false);
  const [recommendError, setRecommendError] = useState<string | null>(null);

  // Track selection and shared song data
  const [inspectedTrack, setInspectedTrack] = useState<CanonicalTrack | null>(
    null,
  );
  const [dossier, setDossier] = useState<TrackDossier | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossierError, setDossierError] = useState<string | null>(null);
  const dossierReqIdRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('m3-theme', theme);
    window.m3Desktop?.setTheme?.(theme);
  }, [theme]);

  useEffect(() => {
    const glassActive = Boolean(
      window.m3Desktop?.glassCapable && desktopPrefs.glassSidebar,
    );
    document.documentElement.classList.toggle('electron-glass', glassActive);
    document.documentElement.classList.toggle(
      'no-glass',
      !desktopPrefs.glassSidebar,
    );
    document.documentElement.classList.toggle(
      'electron-linux-controls',
      Boolean(window.m3Desktop?.customWindowControls),
    );
    document.documentElement.classList.toggle(
      'window-unfocused',
      !windowFocused,
    );
  }, [desktopPrefs.glassSidebar, windowFocused]);

  useEffect(() => {
    const syncWco = () => {
      if (window.m3Desktop?.customWindowControls) {
        document.documentElement.classList.remove('wco');
        return;
      }
      const navWco = (
        navigator as { windowControlsOverlay?: { visible?: boolean } }
      ).windowControlsOverlay?.visible;
      const isWco = Boolean(
        (window.m3Desktop?.isElectron &&
          window.m3Desktop.platform !== 'darwin') ||
          navWco,
      );
      document.documentElement.classList.toggle('wco', isWco);
    };
    syncWco();
  }, []);

  useEffect(() => {
    const desktop = window.m3Desktop;
    if (!desktop?.isElectron) return;
    void desktop
      .getDesktopPrefs?.()
      .then((prefs) => {
        if (prefs) {
          setDesktopPrefs(prefs);
          localStorage.setItem('m3-glass-sidebar', String(prefs.glassSidebar));
        }
      })
      .catch(() => {});

    const unsubPrefs = desktop.onDesktopPrefsChanged?.((prefs) => {
      setDesktopPrefs(prefs);
      localStorage.setItem('m3-glass-sidebar', String(prefs.glassSidebar));
    });
    const unsubWin = desktop.onWindowState?.((st) => {
      setWindowMaximized(Boolean(st.maximized));
      setWindowFocused(st.focused !== false);
    });
    const unsubCmd = desktop.onPlayerCommand?.((cmd) => {
      if (cmd === 'open-palette') setPaletteOpen(true);
      else if (cmd === 'open-settings') setSettingsTab('providers');
    });

    return () => {
      unsubPrefs?.();
      unsubWin?.();
      unsubCmd?.();
    };
  }, []);

  const handleUpdateDesktopPrefs = useCallback(
    async (
      patch: Partial<
        Pick<DesktopPrefs, 'closeToTray' | 'glassSidebar' | 'startHidden'>
      >,
    ) => {
      setDesktopPrefs((prev) => {
        const next = { ...prev, ...patch };
        if (typeof next.glassSidebar === 'boolean') {
          localStorage.setItem('m3-glass-sidebar', String(next.glassSidebar));
        }
        return next;
      });
      try {
        const updated = await window.m3Desktop?.updateDesktopPrefs?.(patch);
        if (updated) {
          setDesktopPrefs(updated);
          localStorage.setItem('m3-glass-sidebar', String(updated.glassSidebar));
        }
      } catch {
        // ignore if running in browser mode
      }
    },
    [],
  );

  useEffect(() => {
    localStorage.setItem('m3-sidebar-open', String(sidebarOpen));
  }, [sidebarOpen]);

  useEffect(() => {
    localStorage.setItem(
      'm3-source-selection',
      JSON.stringify(sourceSelection),
    );
  }, [sourceSelection]);

  useEffect(() => {
    localStorage.setItem('m3-enrich-mode', enrichMode);
  }, [enrichMode]);

  useEffect(() => {
    try {
      const compact = sessions.slice(0, 20).map((s) =>
        s.chatMessages
          ? { ...s, chatMessages: s.chatMessages.slice(-30) }
          : s,
      );
      localStorage.setItem('m3-search-sessions', JSON.stringify(compact));
    } catch {
      // ignore storage quota errors
    }
  }, [sessions]);

  const refreshLibraryData = useCallback(async () => {
    const [provRes, savedRes, plRes, histRes, locRes] = await Promise.all([
      api.getProviders(),
      api.listSavedTracks(),
      api.listPlaylists(true),
      api.listHistory(60),
      api.listLocalTracks(),
    ]);
    setProviders(provRes.providers);
    setSavedTracks(savedRes.items);
    setPlaylists(plRes.playlists);
    setHistory(histRes.items);
    setLocalTracks(locRes.tracks);
    setLocalVariants(locRes.variants);
  }, []);

  useEffect(() => {
    void refreshLibraryData().catch(() => {});
    void api
      .getAiConfig()
      .then((cfg) => {
        setAiConfig(cfg);
        setChatThinkingLevel(cfg.thinkingLevel);
      })
      .catch(() => {});
  }, [refreshLibraryData]);

  // Global hotkeys (Cmd/Ctrl+K, B, 1, 2, Escape, Space, L)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (detailsTrack) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        if (e.key === '1') {
          e.preventDefault();
          setNowPlayingOpen(false);
          setActiveTab('discover');
          setSessionMode('chat');
          return;
        }
        if (e.key === '2') {
          e.preventDefault();
          setNowPlayingOpen(false);
          setActiveTab('discover');
          setSessionMode('search');
          return;
        }
        if (e.key.toLowerCase() === 'l') {
          e.preventDefault();
          setNowPlayingOpen(false);
          setActiveTab('discover');
          setSessionMode('search');
          setSearchFocusTrigger((n) => n + 1);
          return;
        }
      }
      if (e.key === 'Escape') {
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
          return;
        }
        if (settingsTab !== null) {
          e.preventDefault();
          setSettingsTab(null);
          return;
        }
        if (nowPlayingOpen) {
          e.preventDefault();
          setNowPlayingOpen(false);
          return;
        }
      }

      if (paletteOpen || settingsTab !== null) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === '/') {
        e.preventDefault();
        setNowPlayingOpen(false);
        setActiveTab('discover');
        setSessionMode('search');
        setSearchFocusTrigger((n) => n + 1);
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
        return;
      }

      if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === 'ArrowRight') {
        e.preventDefault();
        nextTrack();
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        prevTrack();
        return;
      }

      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        activeTrack
      ) {
        if (e.key.toLowerCase() === 'l') {
          e.preventDefault();
          setNowPlayingOpen((v) => !v);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          seekBy(5000);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          seekBy(-5000);
          return;
        }
        if (e.key.toLowerCase() === 'm') {
          e.preventDefault();
          toggleMute();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    paletteOpen,
    settingsTab,
    detailsTrack,
    nowPlayingOpen,
    activeTrack,
    togglePlay,
    seekBy,
    nextTrack,
    prevTrack,
    toggleMute,
  ]);

  const savedIds = useMemo(
    () => new Set(savedTracks.map((x) => x.track.canonicalId)),
    [savedTracks],
  );

  const recentTracks = useMemo(() => {
    const out: CanonicalTrack[] = [];
    const seen = new Set<string>();
    for (const item of history) {
      if (!seen.has(item.track.canonicalId)) {
        seen.add(item.track.canonicalId);
        out.push(item.track);
      }
      if (out.length >= 6) break;
    }
    if (out.length < 6) {
      for (const item of savedTracks) {
        if (!seen.has(item.track.canonicalId)) {
          seen.add(item.track.canonicalId);
          out.push(item.track);
        }
        if (out.length >= 6) break;
      }
    }
    return out;
  }, [history, savedTracks]);

  const requestedDossier = useRef<string | null>(null);
  const inspectTrack = useCallback(
    async (
      track: CanonicalTrack,
      refresh = false,
      mode = enrichMode,
    ) => {
      const key = `${track.canonicalId}:${mode}`;
      if (!refresh && requestedDossier.current === key) return;
      requestedDossier.current = key;
      setInspectedTrack(track);
      setDossier(null);
      setDossierError(null);
      setDossierLoading(true);
      const reqId = ++dossierReqIdRef.current;

      try {
        const data = await api.getDossier(track, refresh, mode);
        if (dossierReqIdRef.current !== reqId) return;
        setDossier(data);
        setInspectedTrack(data.track);
        updateActiveTrack(data.track);
      } catch (err) {
        if (dossierReqIdRef.current !== reqId) return;
        setDossierError(err instanceof Error ? err.message : String(err));
      } finally {
        if (dossierReqIdRef.current === reqId) {
          setDossierLoading(false);
        }
      }
    },
    [enrichMode, updateActiveTrack],
  );

  const focusTrack =
    activeTab === 'discover' && sessionMode === 'chat' && !chatMessages.length && !chatLoading
      ? activeTrack ?? recentTracks[0] ?? null
      : null;
  const visibleTrack = detailsTrack ?? (nowPlayingOpen ? activeTrack : focusTrack);

  useEffect(() => {
    if (visibleTrack) void inspectTrack(visibleTrack);
  }, [visibleTrack, inspectTrack, inspectedTrack?.canonicalId]);

  const loadRecommendations = useCallback(async (refresh = false) => {
    setRecommendLoading(true);
    setRecommendError(null);
    try {
      const res = await api.getRecommendations(undefined, refresh);
      setRecommendations(res);
    } catch (err) {
      setRecommendError(err instanceof Error ? err.message : String(err));
    } finally {
      setRecommendLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      activeTab === 'recommend' &&
      !recommendations &&
      !recommendLoading &&
      !recommendError
    ) {
      void loadRecommendations(false);
    }
  }, [
    activeTab,
    recommendations,
    recommendLoading,
    recommendError,
    loadRecommendations,
  ]);

  const loadCloudPlaylists = useCallback(async (refresh = false) => {
    setCloudPlaylistsLoading(true);
    setCloudPlaylistsError(null);
    try {
      const res = await api.listCloudPlaylists(undefined, refresh);
      setCloudPlaylists(res);
    } catch (err) {
      setCloudPlaylistsError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloudPlaylistsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      activeTab === 'playlists' &&
      playlistMode === 'cloud' &&
      !cloudPlaylists &&
      !cloudPlaylistsLoading &&
      !cloudPlaylistsError
    ) {
      void loadCloudPlaylists(false);
    }
  }, [
    activeTab,
    playlistMode,
    cloudPlaylists,
    cloudPlaylistsLoading,
    cloudPlaylistsError,
    loadCloudPlaylists,
  ]);

  const executeSearch = useCallback(
    async (
      q: string,
      opts: {
        selection?: SourceSelection;
        enrich?: 'all' | 'source-only';
        autoInspectFirst?: boolean;
        existingSessionId?: string | null;
        refresh?: boolean;
      } = {},
    ) => {
      const trimmed = q.trim();
      if (!trimmed) return;

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const reqId = ++searchReqIdRef.current;

      const sel = opts.selection ?? sourceSelection;
      const mode = opts.enrich ?? enrichMode;
      const targetProviders: ProviderId[] =
        sel.mode === 'single'
          ? [sel.providers[0] ?? 'ytmusic']
          : sel.providers.length > 0
            ? sel.providers
            : ['ytmusic'];

      setActiveTab('discover');
      setSessionMode('search');
      setQuery(trimmed);
      setSearchLoading(true);
      setSearchLoadingMore(false);
      setSearchError(null);
      setSearchResult(null);

      const sessionId =
        opts.existingSessionId ??
        activeSessionId ??
        `ses_${Date.now().toString(36)}`;
      setActiveSessionId(sessionId);

      setSessions((prev) => {
        const entry: SearchSession = {
          id: sessionId,
          kind: 'search',
          query: trimmed,
          selection: sel,
          enrichMode: mode,
          timestamp: Date.now(),
        };
        const rest = prev.filter((x) => x.id !== sessionId);
        return [entry, ...rest].slice(0, 20);
      });

      const detectedUrl = detectMusicUrl(trimmed);
      if (detectedUrl) {
        setPendingSearchProviders([detectedUrl.provider]);
        try {
          const resolved = await api.resolveLink(trimmed, controller.signal);
          if (searchReqIdRef.current !== reqId) return;
          if (!resolved.ok || resolved.tracks.length === 0) {
            setSearchError(resolved.error || tr('未能解析该链接'));
            return;
          }
          const synthetic: UnifiedSearchResponse = {
            query: trimmed,
            tracks: resolved.tracks,
            rawVariantsCount: resolved.tracks.reduce(
              (acc, t) => acc + t.sources.length,
              0,
            ),
            providerStatus: {
              [resolved.provider]: {
                ok: true,
                count: resolved.tracks.length,
                ms: 0,
                hasMore: false,
              },
            },
            elapsedMs: 0,
            page: 1,
            hasMore: false,
            topMatchId: resolved.tracks[0]?.canonicalId,
            resolvedUrl: resolved.sourceUrl,
          };
          setSearchResult(synthetic);
          if (resolved.tracks[0]) {
            void inspectTrack(resolved.tracks[0], false, mode);
          }
        } catch (err) {
          if ((err as { name?: string })?.name === 'AbortError') return;
          if (searchReqIdRef.current === reqId) {
            setSearchError(err instanceof Error ? err.message : String(err));
          }
        } finally {
          if (searchAbortRef.current === controller) {
            searchAbortRef.current = null;
            setSearchLoading(false);
            setPendingSearchProviders([]);
          }
        }
        return;
      }

      setPendingSearchProviders(targetProviders);

      try {
        const finalRes = await api.searchStream(
          {
            q: trimmed,
            providers: targetProviders,
            limit: 25,
            refresh: opts.refresh,
          },
          (ev) => {
            if (searchReqIdRef.current !== reqId) return;
            if (ev.type === 'init') {
              setPendingSearchProviders(ev.providers);
            } else if (ev.type === 'partial') {
              setSearchResult(ev.response);
              setPendingSearchProviders(ev.pendingProviders);
            } else if (ev.type === 'done') {
              setSearchResult(ev.response);
              setPendingSearchProviders([]);
            } else if (ev.type === 'error') {
              setSearchError(ev.message);
            }
          },
          controller.signal,
        );
        if (searchReqIdRef.current !== reqId) return;
        if (finalRes) {
          setSearchResult(finalRes);
        }
        if (opts.autoInspectFirst && finalRes?.tracks[0]) {
          void inspectTrack(finalRes.tracks[0], false, mode);
        }
      } catch (err) {
        if (
          (err as { name?: string })?.name === 'AbortError' ||
          controller.signal.aborted
        ) {
          return;
        }
        if (searchReqIdRef.current === reqId) {
          setSearchError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
          setSearchLoading(false);
          setPendingSearchProviders([]);
        }
      }
    },
    [sourceSelection, enrichMode, activeSessionId, inspectTrack],
  );

  const handleLoadMoreSearch = useCallback(async () => {
    if (
      !searchResult ||
      !searchResult.hasMore ||
      searchLoading ||
      searchLoadingMore
    ) {
      return;
    }

    const reqId = searchReqIdRef.current;
    const moreProviders = Object.entries(searchResult.providerStatus)
      .filter(([, st]) => st.ok && st.hasMore)
      .map(([id]) => id as ProviderId);
    const targetProviders: ProviderId[] =
      moreProviders.length > 0
        ? moreProviders
        : sourceSelection.mode === 'single'
          ? [sourceSelection.providers[0] ?? 'ytmusic']
          : sourceSelection.providers.length > 0
            ? sourceSelection.providers
            : ['ytmusic'];

    setSearchLoadingMore(true);
    try {
      const next = await api.search(
        searchResult.query,
        targetProviders,
        25,
        (searchResult.page ?? 1) + 1,
        searchResult.nextCursors,
      );
      if (searchReqIdRef.current !== reqId) return;
      setSearchResult((prev) => (prev ? mergeSearchPages(prev, next) : next));
    } catch (err) {
      if (searchReqIdRef.current === reqId) {
        setSearchError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (searchReqIdRef.current === reqId) {
        setSearchLoadingMore(false);
      }
    }
  }, [searchResult, searchLoading, searchLoadingMore, sourceSelection]);

  const handleRetrySearchProvider = useCallback(
    async (providerId: ProviderId) => {
      if (!searchResult?.query) return;
      const targetQuery = searchResult.query;
      const reqId = searchReqIdRef.current;
      setPendingSearchProviders((prev) =>
        prev.includes(providerId) ? prev : [...prev, providerId],
      );
      try {
        const recovered = await api.search(targetQuery, [providerId], 25, 1, undefined, {
          refresh: true,
        });
        if (searchReqIdRef.current !== reqId) return;
        setSearchResult((prev) => {
          if (!prev || prev.query !== targetQuery) return prev;
          const merged = mergeSearchPages(prev, recovered);
          return {
            ...merged,
            page: prev.page,
            hasMore: Object.values(merged.providerStatus).some(
              (s) => s.ok && s.hasMore,
            ),
            nextCursors: {
              ...(prev.nextCursors ?? {}),
              ...(recovered.nextCursors ?? {}),
            },
          };
        });
      } finally {
        setPendingSearchProviders((prev) => prev.filter((id) => id !== providerId));
      }
    },
    [searchResult],
  );

  const handleUserSourceSelectionChange = useCallback(
    (next: SourceSelection) => {
      const prevKey = `${sourceSelection.mode}:${[...sourceSelection.providers].sort().join(',')}`;
      const nextKey = `${next.mode}:${[...next.providers].sort().join(',')}`;
      setSourceSelection(next);
      if (
        prevKey !== nextKey &&
        activeTab === 'discover' &&
        sessionMode === 'search' &&
        searchResult?.query &&
        !detectMusicUrl(searchResult.query)
      ) {
        void executeSearch(searchResult.query, { selection: next });
      }
    },
    [sourceSelection, activeTab, sessionMode, searchResult?.query, executeSearch],
  );

  const handleAbortChat = useCallback(() => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setChatLoading(false);
  }, []);

  const handleSendChatMessage = useCallback(
    async (
      rawText: string,
      opts: { existingSessionId?: string | null } = {},
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;

      chatAbortRef.current?.abort();
      const controller = new AbortController();
      chatAbortRef.current = controller;

      setActiveTab('discover');
      setSessionMode('chat');
      setChatError(null);
      setChatLoading(true);

      const sessionId =
        opts.existingSessionId ??
        (activeSessionId?.startsWith('chat_') ? activeSessionId : null) ??
        `chat_${Date.now().toString(36)}`;
      setActiveSessionId(sessionId);

      const userMsg: ChatMessageRecord = {
        id: `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: trimmed,
        timestamp: Date.now(),
      };

      const prevMsgs = chatMessagesRef.current;
      const nextMsgsWithUser = [...prevMsgs, userMsg].slice(-30);
      chatMessagesRef.current = nextMsgsWithUser;
      setChatMessages(nextMsgsWithUser);

      const lyricsSnippet =
        includeNowPlayingContext &&
        activeTrack &&
        dossier?.canonicalId === activeTrack.canonicalId &&
        dossier.lyrics[0]?.lines?.length
          ? dossier.lyrics[0].lines
              .slice(0, 10)
              .map((l) => l.text)
              .join('\n')
          : undefined;

      const preferredProviders =
        sourceSelection.mode === 'single'
          ? [sourceSelection.providers[0] ?? 'ytmusic']
          : sourceSelection.providers;

      try {
        const res = await api.sendAiChat(
          {
            message: trimmed,
            thinkingLevel: chatThinkingLevel,
            history: prevMsgs.slice(-12).map((m) => ({
              role: m.role,
              text: m.text.slice(0, 4000),
            })),
            context: {
              activeTrack: includeNowPlayingContext ? activeTrack : null,
              isPlaying,
              lyricsSnippet,
              preferredProviders,
            },
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;
        let actionNote: string | undefined;
        if (res.action?.autoExecute && res.tracks.length > 0) {
          if (res.action.type === 'play_now') {
            playTrack(res.tracks[0], undefined, res.tracks);
            void inspectTrack(res.tracks[0]);
            actionNote = tr('正在播放《{0}》', res.tracks[0].title);
          } else if (res.action.type === 'play_next') {
            playNextTrack(res.tracks[0]);
            actionNote = tr('下一首将播放《{0}》', res.tracks[0].title);
          } else if (res.action.type === 'add_to_queue') {
            for (const t of res.tracks) {
              enqueueTrack(t);
            }
            actionNote = tr('已加入 {0} 首到队列', res.tracks.length);
          }
        }

        const assistantMsg: ChatMessageRecord = {
          id: `ast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: res.reply,
          tracks: res.tracks,
          action: res.action,
          followUps: res.followUps,
          skillsUsed: res.skillsUsed,
          actionNote,
          timestamp: Date.now(),
        };

        const finalMsgs = [...nextMsgsWithUser, assistantMsg].slice(-30);
        chatMessagesRef.current = finalMsgs;
        setChatMessages(finalMsgs);

        setSessions((prev) => {
          const existingTitle = prev.find((x) => x.id === sessionId)?.query;
          const entry: SearchSession = {
            id: sessionId,
            kind: 'chat',
            query: existingTitle || trimmed.slice(0, 36),
            selection: sourceSelection,
            enrichMode,
            chatMessages: finalMsgs,
            timestamp: Date.now(),
          };
          const rest = prev.filter((x) => x.id !== sessionId);
          return [entry, ...rest].slice(0, 20);
        });
      } catch (err) {
        if (controller.signal.aborted || (err as { name?: string })?.name === 'AbortError') {
          return;
        }
        setChatError(err instanceof Error ? err.message : String(err));
      } finally {
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
          setChatLoading(false);
        }
      }
    },
    [
      activeSessionId,
      includeNowPlayingContext,
      activeTrack,
      dossier,
      sourceSelection,
      chatThinkingLevel,
      isPlaying,
      playTrack,
      inspectTrack,
      playNextTrack,
      enqueueTrack,
      enrichMode,
    ],
  );

  const handleRetryLastChat = useCallback(() => {
    const msgs = chatMessagesRef.current;
    let userIdx = msgs.length - 1;
    while (userIdx >= 0 && msgs[userIdx].role !== 'user') {
      userIdx -= 1;
    }
    if (userIdx < 0) return;
    const prompt = msgs[userIdx].text;
    const prefix = msgs.slice(0, userIdx);
    chatMessagesRef.current = prefix;
    setChatMessages(prefix);
    void handleSendChatMessage(prompt, {
      existingSessionId: activeSessionId,
    });
  }, [activeSessionId, handleSendChatMessage]);

  const handleAskAiFromOverlay = useCallback(
    (track: CanonicalTrack) => {
      setNowPlayingOpen(false);
      void handleSendChatMessage(
        `Tell me about "${track.title}" by ${track.artists.join(', ')}`,
      );
    },
    [handleSendChatMessage],
  );

  const handleSaveChatPlaylist = useCallback(
    async (messageId: string, name: string, tracks: CanonicalTrack[]) => {
      const created = await api.createPlaylist(name, tr('AI 推荐'));
      if (tracks.length > 0) {
        await api.addPlaylistItemsBatch(created.playlist.id, tracks);
      }
      const res = await api.listPlaylists(true);
      setPlaylists(res.playlists);

      const savedName = created.playlist.name;
      setChatMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, savedPlaylistName: savedName } : m,
        ),
      );
      setSessions((prev) =>
        prev.map((s) =>
          s.kind === 'chat' && s.chatMessages
            ? {
                ...s,
                chatMessages: s.chatMessages.map((m) =>
                  m.id === messageId ? { ...m, savedPlaylistName: savedName } : m,
                ),
              }
            : s,
        ),
      );
    },
    [],
  );

  const handleNewSearch = () => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    searchReqIdRef.current += 1;
    setSearchLoading(false);
    setSearchLoadingMore(false);
    setPendingSearchProviders([]);
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setChatLoading(false);
    setActiveTab('discover');
    setActiveSessionId(null);
    setSearchResult(null);
    setSearchError(null);
    setQuery('');
    setChatInput('');
    chatMessagesRef.current = [];
    setChatMessages([]);
    setChatError(null);
  };

  const handleSelectSession = (session: SearchSession) => {
    if (session.id !== activeSessionId) setChatInput('');
    setSourceSelection(session.selection);
    setEnrichMode(session.enrichMode);
    setActiveSessionId(session.id);
    if (session.kind === 'chat') {
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      setChatLoading(false);
      setActiveTab('discover');
      setSessionMode('chat');
      const restored = session.chatMessages ?? [];
      chatMessagesRef.current = restored;
      setChatMessages(restored);
      setChatError(null);
      return;
    }
    setSessionMode('search');
    void executeSearch(session.query, {
      selection: session.selection,
      enrich: session.enrichMode,
      existingSessionId: session.id,
    });
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) {
      handleNewSearch();
    }
  };

  const handleToggleSave = async (track: CanonicalTrack) => {
    if (savedIds.has(track.canonicalId)) {
      await api.deleteSavedTrack(track.canonicalId);
      setSavedTracks((prev) =>
        prev.filter((x) => x.track.canonicalId !== track.canonicalId),
      );
    } else {
      const saved = await api.saveTrack(track);
      setSavedTracks((prev) => [
        saved,
        ...prev.filter((x) => x.track.canonicalId !== track.canonicalId),
      ]);
    }
  };

  const localFolders = useMemo(() => {
    const loc = providers.find((p) => p.manifest.id === 'local');
    const raw = loc?.config?.folders;
    return Array.isArray(raw)
      ? raw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  }, [providers]);

  const handleScanLocal = async () => {
    setScanningLocal(true);
    setScanMessage(null);
    try {
      const res = await api.scanLocal();
      if (res.missingFolders && res.missingFolders.length > 0) {
        const first = res.missingFolders[0];
        const prefix = `${first.path} (${first.reason})`;
        setScanMessage(
          res.scanned > 0
            ? tr('已扫描 {0} 首（新增/更新 {1}）· 目录不可访问: {2}', res.scanned, res.addedOrUpdated, prefix)
            : tr('目录不可访问: {0}', prefix),
        );
      } else {
        setScanMessage(
          tr('已扫描 {0} 首（新增/更新 {1}）', res.scanned, res.addedOrUpdated),
        );
      }
      const locRes = await api.listLocalTracks();
      setLocalTracks(locRes.tracks);
      setLocalVariants(locRes.variants);
      return res;
    } catch (err) {
      setScanMessage(
        tr('扫描失败: {0}', err instanceof Error ? err.message : String(err)),
      );
      return null;
    } finally {
      setScanningLocal(false);
    }
  };

  const handlePickLocalFolders = async () => {
    const picker = window.m3Desktop?.pickLocalFolders;
    if (!picker) {
      setSettingsTab('providers');
      return;
    }
    const picked = await picker();
    if (picked.canceled || picked.paths.length === 0) return;
    const merged = Array.from(new Set([...localFolders, ...picked.paths]));
    const updated = await api.updateProviderConfig('local', true, {
      folders: merged,
    });
    setProviders((prev) =>
      prev.map((p) =>
        p.manifest.id === updated.provider.manifest.id ? updated.provider : p,
      ),
    );
    await handleScanLocal();
  };

  const handleCreatePlaylist = async (name: string, description = '') => {
    const created = await api.createPlaylist(name, description);
    const res = await api.listPlaylists(true);
    setPlaylists(res.playlists);
    setSelectedPlaylistId(created.playlist.id);
    setPlaylistMode('local');
    setActiveTab('playlists');
  };

  const handleDeletePlaylist = async (id: string) => {
    await api.deletePlaylist(id);
    setPlaylists((prev) => prev.filter((p) => p.id !== id));
    if (selectedPlaylistId === id) {
      setSelectedPlaylistId('');
    }
  };

  const handleAddToPlaylist = async (
    playlistId: string,
    track: CanonicalTrack,
  ) => {
    await api.addPlaylistItem(playlistId, track);
    const res = await api.listPlaylists(true);
    setPlaylists(res.playlists);
  };

  const handleRemovePlaylistItem = async (
    playlistId: string,
    itemId: string,
  ) => {
    await api.removePlaylistItem(playlistId, itemId);
    const res = await api.listPlaylists(true);
    setPlaylists(res.playlists);
  };

  const handleImportPlaylist = async (
    name: string,
    tracks: CanonicalTrack[],
  ) => {
    const created = await api.createPlaylist(name, '');
    if (tracks.length > 0) {
      await api.addPlaylistItemsBatch(created.playlist.id, tracks);
    }
    const res = await api.listPlaylists(true);
    setPlaylists(res.playlists);
    setSelectedPlaylistId(created.playlist.id);
    setPlaylistMode('local');
    setActiveTab('playlists');
  };

  const openCloudPlaylist = (playlist: CloudPlaylistSummary | null) => {
    setSelectedCloud(playlist);
    setPlaylistMode('cloud');
    setActiveTab('playlists');
  };

  function trackCardProps(track: CanonicalTrack): TrackCardProps {
    const matches = inspectedTrack?.canonicalId === track.canonicalId;
    return {
      track,
      dossier: matches ? dossier : null,
      loading: !matches || dossierLoading,
      error: matches ? dossierError : null,
      onRefresh: () => void inspectTrack(track, true),
      isSaved: savedIds.has(track.canonicalId),
      onToggleSave: handleToggleSave,
      onStartRadio: (seed) => {
        setDetailsTrack(null);
        handleStartRadioFromTrack(seed);
      },
    };
  }

  // Keep navigation controls responsive while the current page stays visible
  // until React can commit the next lazy chunk, even on rapid tab changes.
  const page = useDeferredValue(useMemo(() => ({
    tab: activeTab, sessionMode, librarySubTab, playlistMode, selectedPlaylistId, selectedCloud,
  }), [activeTab, sessionMode, librarySubTab, playlistMode, selectedPlaylistId, selectedCloud]));

  const sidebarSections: SidebarSectionsProps = {
    playlistsOpen,
    onTogglePlaylists: () => {
      setPlaylistsOpen(!playlistsOpen);
      if (!playlistsOpen && !cloudPlaylistsLoading) void loadCloudPlaylists(true);
    },
    playlists,
    selectedPlaylistId:
      activeTab === 'playlists' && playlistMode === 'local' ? selectedPlaylistId : null,
    cloudData: cloudPlaylists,
    cloudLoading: cloudPlaylistsLoading,
    cloudError: cloudPlaylistsError,
    onRetryCloud: () => void loadCloudPlaylists(true),
    selectedCloud:
      activeTab === 'playlists' && playlistMode === 'cloud' ? selectedCloud : null,
    onOpenPlaylist: (id) => {
      setSelectedPlaylistId(id);
      setPlaylistMode('local');
      setActiveTab('playlists');
    },
    onOpenCloudPlaylist: openCloudPlaylist,
    onCreatePlaylist: handleCreatePlaylist,
    sessions,
    activeSessionId: activeTab === 'discover' || activeTab === 'hub' ? activeSessionId : null,
    onSelectSession: handleSelectSession,
    onDeleteSession: handleDeleteSession,
  };

  return (
    <div
      style={{ '--sidebar-width': `${sidebarWidth}px` } as React.CSSProperties}
      className={`m3-hark-sky h-dvh w-screen overflow-clip flex text-[var(--foreground)] ${
        skyWebglActive ? 'm3-sky-webgl-active' : ''
      }`}
    >
      <HarkSkyCanvas
        enabled={skySettings.enabled}
        theme={theme}
        timeMode={skySettings.timeMode}
        weather={skySettings.weatherSync ? skyWeather : null}
        onActiveChange={setSkyWebglActive}
      />
      <WindowControls
        maximized={windowMaximized}
        closeToTray={desktopPrefs.closeToTray}
      />

      <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto]">
        <Sidebar
          open={sidebarOpen && !isCompactViewport}
          onToggleOpen={() => setSidebarOpen((v) => !v)}
          activeTab={activeTab}
          librarySubTab={librarySubTab}
          onSelectTab={(tab) => {
            setActiveTab(tab);
            if (tab === 'history') {
              void api.listHistory(60).then((r) => setHistory(r.items));
            }
          }}
          sections={sidebarSections}
          onNewSearch={handleNewSearch}
          onRunSearch={(q) => void executeSearch(q, { existingSessionId: null })}
          providers={providers}
          onOpenLibraryTab={(sub) => {
            setLibrarySubTab(sub);
            setActiveTab('library');
          }}
        />

        {/* Main Content Deck */}
        <Suspense fallback={null}>
          <WorkspacePane tab={page.tab}>
            {page.tab === 'hub' && (
              <SidebarHubView
                sections={sidebarSections}
                onSelectTopMode={handleSelectTopMode}
                onNewSearch={handleNewSearch}
                onOpenRadio={() => setActiveTab('radio')}
                onOpenRecommend={() => setActiveTab('recommend')}
                onOpenLibraryTab={(sub) => {
                  setLibrarySubTab(sub);
                  setActiveTab('library');
                }}
                onOpenHistory={() => {
                  setActiveTab('history');
                  void api.listHistory(60).then((r) => setHistory(r.items));
                }}
                onOpenSettings={(tab) => setSettingsTab(tab)}
                theme={theme}
                onToggleTheme={() =>
                  setTheme((t) => (t === 'dark' ? 'light' : 'dark'))
                }
                onOpenPalette={() => setPaletteOpen(true)}
              />
            )}

            {page.tab === 'discover' && (
              <SearchWorkspace
                theme={theme}
                compactMode={isCompactViewport}
                onSelectTopMode={handleSelectTopMode}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen((v) => !v)}
                sessionMode={page.sessionMode}
                onSessionModeChange={setSessionMode}
                onNewSession={handleNewSearch}
                query={query}
                onQueryChange={setQuery}
                onSearch={(q) => void executeSearch(q)}
                loading={searchLoading}
                loadingMore={searchLoadingMore}
                pendingProviders={pendingSearchProviders}
                onLoadMore={() => void handleLoadMoreSearch()}
                onRetryProvider={(pid) => void handleRetrySearchProvider(pid)}
                onRefreshSearch={() => {
                  if (searchResult?.query) {
                    void executeSearch(searchResult.query, { refresh: true });
                  }
                }}
                recentSessions={sessions}
                onDeleteRecentSession={handleDeleteSession}
                focusSearchTrigger={searchFocusTrigger}
                onOpenRecommend={() => setActiveTab('recommend')}
                error={searchError}
                result={searchResult}
                providers={providers}
                sourceSelection={sourceSelection}
                onSourceSelectionChange={handleUserSourceSelectionChange}
                enrichMode={enrichMode}
                onEnrichModeChange={setEnrichMode}
                onOpenSettings={() => setSettingsTab('providers')}
                onOpenAiSettings={() => setSettingsTab('ai')}
                onOpenPalette={() => setPaletteOpen(true)}
                aiConfig={aiConfig}
                chatMessages={chatMessages}
                chatInput={chatInput}
                onChatInputChange={setChatInput}
                includeNowPlayingContext={includeNowPlayingContext}
                onToggleIncludeNowPlayingContext={() => setIncludeNowPlayingContext((v) => !v)}
                chatLoading={chatLoading}
                chatError={chatError}
                chatThinkingLevel={chatThinkingLevel}
                onChatThinkingLevelChange={setChatThinkingLevel}
                onSendChat={(text) => void handleSendChatMessage(text)}
                onAbortChat={handleAbortChat}
                onRetryLastChat={handleRetryLastChat}
                onSaveChatPlaylist={handleSaveChatPlaylist}
                onAskAiAboutQuery={(prompt) => void handleSendChatMessage(prompt)}
                selectedTrackId={inspectedTrack?.canonicalId}
                focusCard={focusTrack && trackCardProps(focusTrack)}
                onOpenDetails={setDetailsTrack}
                recentTracks={recentTracks}
                onOpenNowPlaying={() => setNowPlayingOpen(true)}
                onInspectTrack={(t) => void inspectTrack(t)}
                savedIds={savedIds}
                onToggleSave={(t) => void handleToggleSave(t)}
                playlists={playlists}
                onAddToPlaylist={(pid, t) => void handleAddToPlaylist(pid, t)}
              />
            )}

            {page.tab === 'radio' && (
              <RadioView
                shortcutsEnabled={activeTab === 'radio' && !detailsTrack && !paletteOpen && !nowPlayingOpen && settingsTab === null}
                compactMode={isCompactViewport}
                onSelectTopMode={handleSelectTopMode}
                onOpenPalette={() => setPaletteOpen(true)}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen((v) => !v)}
                radioSource={radioSource}
                onOpenRadioSettings={() => setSettingsTab('providers')}
                savedIds={savedIds}
                playlists={playlists}
                onToggleSave={(t) => void handleToggleSave(t)}
                onAddToPlaylist={(pid, t) => void handleAddToPlaylist(pid, t)}
                onInspectTrack={setDetailsTrack}
                incomingSeed={incomingRadioSeed}
                onConsumeIncomingSeed={() => setIncomingRadioSeed(null)}
              />
            )}

            {(page.tab === 'recommend' || recommendations || recommendLoading) && (
              <Activity mode={page.tab === 'recommend' ? 'visible' : 'hidden'}>
                <RecommendView
                  compactMode={isCompactViewport}
                  onSelectTopMode={handleSelectTopMode}
                  onOpenPalette={() => setPaletteOpen(true)}
                  sidebarOpen={sidebarOpen}
                  onToggleSidebar={() => setSidebarOpen((v) => !v)}
                  data={recommendations}
                  qqProvider={providers.find((p) => p.manifest.id === 'qqmusic')}
                  loading={recommendLoading}
                  error={recommendError}
                  playlists={playlists}
                  selectedTrackId={inspectedTrack?.canonicalId}
                  savedIds={savedIds}
                  onRefresh={() => void loadRecommendations(true)}
                  onToggleSave={(t) => void handleToggleSave(t)}
                  onAddToPlaylist={(pid, t) => void handleAddToPlaylist(pid, t)}
                  onInspectTrack={(t) => void inspectTrack(t)}
                />
              </Activity>
            )}

            {page.tab === 'library' && (
              <LibraryView
                compactMode={isCompactViewport}
                onSelectTopMode={handleSelectTopMode}
                onOpenPalette={() => setPaletteOpen(true)}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen((v) => !v)}
                subTab={page.librarySubTab}
                savedTracks={savedTracks}
                localTracks={localTracks}
                localVariants={localVariants}
                playlists={playlists}
                scanningLocal={scanningLocal}
                scanMessage={scanMessage}
                localFolders={localFolders}
                selectedTrackId={inspectedTrack?.canonicalId}
                savedIds={savedIds}
                onScanLocal={() => {
                  void handleScanLocal();
                }}
                onPickLocalFolders={() => void handlePickLocalFolders()}
                onOpenLocalSettings={() => setSettingsTab('providers')}
                onRemoveSaved={(id) => {
                  void api.deleteSavedTrack(id).then(() => {
                    setSavedTracks((prev) =>
                      prev.filter((x) => x.track.canonicalId !== id),
                    );
                  });
                }}
                onToggleSave={(t) => void handleToggleSave(t)}
                onAddToPlaylist={(pid, t) => void handleAddToPlaylist(pid, t)}
                onInspectTrack={(t) => void inspectTrack(t)}
              />
            )}

            {(page.tab === 'playlists' || (page.playlistMode === 'cloud' && page.selectedCloud)) && (
              <Activity mode={page.tab === 'playlists' ? 'visible' : 'hidden'}>
                <PlaylistsView
                  compactMode={isCompactViewport}
                  onSelectTopMode={handleSelectTopMode}
                  onOpenPalette={() => setPaletteOpen(true)}
                  sidebarOpen={sidebarOpen}
                  onToggleSidebar={() => setSidebarOpen((v) => !v)}
                  mode={page.playlistMode}
                  selectedCloud={page.playlistMode === 'cloud' ? page.selectedCloud : null}
                  onSelectCloud={setSelectedCloud}
                  playlists={playlists}
                  selectedPlaylistId={page.selectedPlaylistId}
                  cloudData={cloudPlaylists}
                  cloudLoading={cloudPlaylistsLoading}
                  cloudError={cloudPlaylistsError}
                  onRefreshCloud={() => void loadCloudPlaylists(true)}
                  selectedTrackId={inspectedTrack?.canonicalId}
                  savedIds={savedIds}
                  onCreatePlaylist={handleCreatePlaylist}
                  onDeletePlaylist={handleDeletePlaylist}
                  onAddToPlaylist={handleAddToPlaylist}
                  onRemoveItem={handleRemovePlaylistItem}
                  onImportPlaylist={handleImportPlaylist}
                  onToggleSave={(t) => void handleToggleSave(t)}
                  onInspectTrack={(t) => void inspectTrack(t)}
                />
              </Activity>
            )}

            {page.tab === 'history' && (
              <HistoryView
                compactMode={isCompactViewport}
                onSelectTopMode={handleSelectTopMode}
                onOpenPalette={() => setPaletteOpen(true)}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen((v) => !v)}
                items={history}
                playlists={playlists}
                selectedTrackId={inspectedTrack?.canonicalId}
                savedIds={savedIds}
                onRefresh={() =>
                  void api.listHistory(60).then((r) => setHistory(r.items))
                }
                onToggleSave={(t) => void handleToggleSave(t)}
                onAddToPlaylist={(pid, t) => void handleAddToPlaylist(pid, t)}
                onInspectTrack={(t) => void inspectTrack(t)}
              />
            )}
          </WorkspacePane>
        </Suspense>

        <PlayerDock
          showSettings={sidebarOpen && !isCompactViewport}
          onOpenRadio={() => setActiveTab('radio')}
          onInspectTrack={setDetailsTrack}
          onOpenSettings={() => setSettingsTab('providers')}
          onOpenNowPlaying={() => setNowPlayingOpen(true)}
        />
      </div>

      <Suspense fallback={null}>
        {nowPlayingOpen && (
          <NowPlayingOverlay
            open={nowPlayingOpen}
            compactMode={isCompactViewport}
            onClose={() => setNowPlayingOpen(false)}
            dossier={dossier}
            dossierLoading={dossierLoading}
            isSaved={activeTrack ? savedIds.has(activeTrack.canonicalId) : false}
            onToggleSave={(t) => void handleToggleSave(t)}
            onAskAi={handleAskAiFromOverlay}
          />
        )}

        {detailsTrack && (
          <TrackDetailsDialog
            {...trackCardProps(detailsTrack)}
            onClose={() => setDetailsTrack(null)}
          />
        )}

        {/* Settings Overlay Modal */}
        {settingsTab !== null && (
          <SettingsModal
            open
            tab={settingsTab}
            onTabChange={setSettingsTab}
            onClose={() => setSettingsTab(null)}
            providers={providers}
            onProviderUpdated={(next) =>
              setProviders((prev) =>
                prev.map((p) =>
                  p.manifest.id === next.manifest.id ? next : p,
                ),
              )
            }
            localCount={localTracks.length}
            scanningLocal={scanningLocal}
            scanMessage={scanMessage}
            onScanLocal={() => handleScanLocal()}
            onResolveInM3={(q) =>
              void executeSearch(q, {
                autoInspectFirst: true,
                existingSessionId: null,
              })
            }
            theme={theme}
            onSetTheme={setTheme}
            skySettings={skySettings}
            onUpdateSkySettings={handleUpdateSkySettings}
            skyWeather={skyWeather}
            skyWebglActive={skyWebglActive}
            onRefreshSkyWeather={() => void refreshSkyWeather(true)}
            desktopPrefs={desktopPrefs}
            onUpdateDesktopPrefs={(patch) => void handleUpdateDesktopPrefs(patch)}
            onAiConfigUpdated={(next) => {
              setAiConfig(next);
              setChatThinkingLevel(next.thinkingLevel);
            }}
            radioSource={radioSource}
            onChangeRadioSource={handleChangeRadioSource}
          />
        )}

        {/* Command Palette */}
        {paletteOpen && (
          <CommandPalette
            open
            onClose={() => setPaletteOpen(false)}
            onSearchQuery={(q) =>
              void executeSearch(q, {
                autoInspectFirst: true,
                existingSessionId: null,
              })
            }
            onNewSearch={handleNewSearch}
            onOpenAiChat={() => {
              setActiveTab('discover');
              setSessionMode('chat');
            }}
            onSelectTab={setActiveTab}
            onOpenCloudPlaylists={() => openCloudPlaylist(null)}
            onOpenLibraryTab={(sub) => {
              setLibrarySubTab(sub);
              setActiveTab('library');
            }}
            onOpenSettings={(tab) => setSettingsTab(tab)}
            onToggleTheme={() =>
              setTheme((t) => (t === 'dark' ? 'light' : 'dark'))
            }
            onScanLocal={() => void handleScanLocal()}
            onOpenNowPlaying={() => setNowPlayingOpen(true)}
            theme={theme}
          />
        )}
      </Suspense>
    </div>
  );
}

export function App() {
  return (
    <PlayerProvider>
      <Workbench />
    </PlayerProvider>
  );
}
