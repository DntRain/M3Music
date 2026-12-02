use std::collections::HashSet;

use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use tokio::sync::mpsc;

use crate::api::{M3Client, ScanLocalRes, TestProviderRes};
use crate::art::AlbumArtGrid;
use crate::models::{
    CanonicalTrack, LocalTrackRecord, LyricBundle, PlayHistoryEntry, Playlist,
    ProviderPublicState, SavedTrackEntry, SourceVariant, SystemMediaState, TrackDossier,
    UnifiedSearchResponse, format_duration, provider_short_label,
};
use crate::player::{MpvPlayer, PlayState, PlaybackStatus, open_external_url};
use crate::theme::RmpcTheme;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActiveTab {
    Queue,
    Search,
    Sources,
    Lyrics,
    Library,
    Playlists,
    Bridge,
}

impl ActiveTab {
    pub const ALL: [ActiveTab; 7] = [
        ActiveTab::Queue,
        ActiveTab::Search,
        ActiveTab::Sources,
        ActiveTab::Lyrics,
        ActiveTab::Library,
        ActiveTab::Playlists,
        ActiveTab::Bridge,
    ];

    pub fn label(self) -> &'static str {
        match self {
            ActiveTab::Queue => "1:Queue",
            ActiveTab::Search => "2:Search",
            ActiveTab::Sources => "3:Sources",
            ActiveTab::Lyrics => "4:Lyrics&Info",
            ActiveTab::Library => "5:Library",
            ActiveTab::Playlists => "6:Playlists",
            ActiveTab::Bridge => "7:Bridge",
        }
    }

    pub fn next(self) -> Self {
        let idx = Self::ALL.iter().position(|&t| t == self).unwrap_or(0);
        Self::ALL[(idx + 1) % Self::ALL.len()]
    }

    pub fn prev(self) -> Self {
        let idx = Self::ALL.iter().position(|&t| t == self).unwrap_or(0);
        Self::ALL[(idx + Self::ALL.len() - 1) % Self::ALL.len()]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputMode {
    Normal,
    Search,
    Command,
    NewPlaylist,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModalKind {
    None,
    Help,
    SongInfo,
    SourcePicker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceCategoryFilter {
    All,
    Cn,
    Global,
    Local,
    Info,
}

impl SourceCategoryFilter {
    pub const ALL: [SourceCategoryFilter; 5] = [
        SourceCategoryFilter::All,
        SourceCategoryFilter::Cn,
        SourceCategoryFilter::Global,
        SourceCategoryFilter::Local,
        SourceCategoryFilter::Info,
    ];

    pub fn label(self) -> &'static str {
        match self {
            SourceCategoryFilter::All => "All (全部)",
            SourceCategoryFilter::Cn => "CN (国内平台)",
            SourceCategoryFilter::Global => "Global (海外平台)",
            SourceCategoryFilter::Local => "Local (本地/自建)",
            SourceCategoryFilter::Info => "Info (歌词/百科)",
        }
    }

    pub fn matches(self, cat: &str) -> bool {
        match self {
            SourceCategoryFilter::All => true,
            SourceCategoryFilter::Cn => cat == "cn",
            SourceCategoryFilter::Global => cat == "global",
            SourceCategoryFilter::Local => cat == "local",
            SourceCategoryFilter::Info => cat == "info",
        }
    }
}

pub enum AppEvent {
    ProvidersLoaded(Result<Vec<ProviderPublicState>, String>),
    SearchCompleted {
        res: Result<UnifiedSearchResponse, String>,
    },
    DossierCompleted {
        canonical_id: String,
        res: Result<TrackDossier, String>,
    },
    CoverLoaded {
        canonical_id: String,
        res: Result<AlbumArtGrid, String>,
    },
    SavedLoaded(Result<Vec<SavedTrackEntry>, String>),
    LocalLoaded(Result<(Vec<LocalTrackRecord>, Vec<SourceVariant>), String>),
    LocalScanned(Result<ScanLocalRes, String>),
    PlaylistsLoaded(Result<Vec<Playlist>, String>),
    HistoryLoaded(Result<Vec<PlayHistoryEntry>, String>),
    BridgeLoaded(Result<SystemMediaState, String>),
    ProviderTested {
        id: String,
        res: Result<TestProviderRes, String>,
    },
    StatusNotice(String),
}

pub struct App {
    pub theme: RmpcTheme,
    pub client: Option<M3Client>,
    pub mpv: Option<MpvPlayer>,
    pub tx: mpsc::UnboundedSender<AppEvent>,
    pub should_quit: bool,

    pub active_tab: ActiveTab,
    pub input_mode: InputMode,
    pub modal: ModalKind,
    pub focused_pane: usize, // 0 = left, 1 = right

    // Search & Vendor/Model Source Selection
    pub search_input: String,
    pub command_input: String,
    pub new_playlist_input: String,
    pub search_loading: bool,
    pub search_result: Option<UnifiedSearchResponse>,
    pub search_selected: usize,

    pub providers: Vec<ProviderPublicState>,
    pub multi_source_mode: bool,
    pub selected_sources: Vec<String>,
    pub enrich_all: bool,
    pub source_cat_idx: usize,
    pub source_list_idx: usize,
    pub source_picker_idx: usize,

    // Playback & Queue
    pub queue: Vec<CanonicalTrack>,
    pub queue_selected: usize,
    pub current_queue_idx: Option<usize>,
    pub current_track: Option<CanonicalTrack>,
    pub current_source_provider: Option<String>,
    pub current_quality: Option<String>,
    pub play_state: PlayState,
    pub elapsed_ms: u64,
    pub duration_ms: u64,
    pub volume: u8,
    pub repeat: bool,
    pub random: bool,
    pub single: bool,

    // Dossier, Lyrics & Cover Art
    pub active_dossier: Option<TrackDossier>,
    pub dossier_loading: bool,
    pub active_lyric_idx: usize,
    pub show_translation: bool,
    pub show_romaji: bool,
    pub lyric_offset_ms: i64,
    pub comment_scroll: usize,
    pub album_art: Option<AlbumArtGrid>,
    pub art_track_id: Option<String>,

    // Library, Playlists, History, Bridge
    pub saved_tracks: Vec<SavedTrackEntry>,
    pub saved_ids: HashSet<String>,
    pub local_records: Vec<LocalTrackRecord>,
    pub local_tracks: Vec<CanonicalTrack>,
    pub library_sub_tab: usize, // 0 = Saved, 1 = Local
    pub library_selected: usize,

    pub playlists: Vec<Playlist>,
    pub playlist_selected: usize,
    pub playlist_item_selected: usize,

    pub history: Vec<PlayHistoryEntry>,
    pub bridge_state: Option<SystemMediaState>,

    pub status_message: String,
}

impl App {
    pub fn new(
        theme: RmpcTheme,
        client: Option<M3Client>,
        mpv: Option<MpvPlayer>,
        tx: mpsc::UnboundedSender<AppEvent>,
    ) -> Self {
        Self {
            theme,
            client,
            mpv,
            tx,
            should_quit: false,
            active_tab: ActiveTab::Search,
            input_mode: InputMode::Normal,
            modal: ModalKind::None,
            focused_pane: 0,
            search_input: String::new(),
            command_input: String::new(),
            new_playlist_input: String::new(),
            search_loading: false,
            search_result: None,
            search_selected: 0,
            providers: Vec::new(),
            multi_source_mode: true,
            selected_sources: vec![
                "qqmusic".to_string(),
                "ytmusic".to_string(),
                "apple".to_string(),
                "netease".to_string(),
                "deezer".to_string(),
                "local".to_string(),
            ],
            enrich_all: true,
            source_cat_idx: 0,
            source_list_idx: 0,
            source_picker_idx: 0,
            queue: Vec::new(),
            queue_selected: 0,
            current_queue_idx: None,
            current_track: None,
            current_source_provider: None,
            current_quality: None,
            play_state: PlayState::Stopped,
            elapsed_ms: 0,
            duration_ms: 0,
            volume: 85,
            repeat: false,
            random: false,
            single: false,
            active_dossier: None,
            dossier_loading: false,
            active_lyric_idx: 0,
            show_translation: true,
            show_romaji: true,
            lyric_offset_ms: 0,
            comment_scroll: 0,
            album_art: None,
            art_track_id: None,
            saved_tracks: Vec::new(),
            saved_ids: HashSet::new(),
            local_records: Vec::new(),
            local_tracks: Vec::new(),
            library_sub_tab: 0,
            library_selected: 0,
            playlists: Vec::new(),
            playlist_selected: 0,
            playlist_item_selected: 0,
            history: Vec::new(),
            bridge_state: None,
            status_message: "按 `/` 搜歌 · `m` 切换音源模型 · `~` 查看快捷键".to_string(),
        }
    }

    pub fn bootstrap_async(&self) {
        let Some(client) = self.client.clone() else {
            return;
        };
        let tx = self.tx.clone();
        tokio::spawn(async move {
            let _ = tx.send(AppEvent::ProvidersLoaded(client.get_providers().await));
            let _ = tx.send(AppEvent::SavedLoaded(client.list_saved().await));
            let _ = tx.send(AppEvent::LocalLoaded(client.list_local().await));
            let _ = tx.send(AppEvent::PlaylistsLoaded(client.list_playlists().await));
            let _ = tx.send(AppEvent::HistoryLoaded(client.list_history().await));
            let _ = tx.send(AppEvent::BridgeLoaded(client.get_bridge_status().await));
        });
    }

    pub fn active_source_label(&self) -> String {
        if self.multi_source_mode && self.selected_sources.len() > 1 {
            format!("Multi({})", self.selected_sources.len())
        } else {
            self.selected_sources
                .first()
                .map(|s| provider_short_label(s).to_string())
                .unwrap_or_else(|| "None".to_string())
        }
    }

    pub fn searchable_providers(&self) -> Vec<&ProviderPublicState> {
        self.providers
            .iter()
            .filter(|p| p.manifest.capabilities.iter().any(|c| c == "search"))
            .collect()
    }

    pub fn filtered_category_providers(&self) -> Vec<&ProviderPublicState> {
        let cat = SourceCategoryFilter::ALL[self.source_cat_idx % SourceCategoryFilter::ALL.len()];
        self.providers
            .iter()
            .filter(|p| cat.matches(&p.manifest.category))
            .collect()
    }

    pub fn current_lyric_bundle(&self) -> Option<&LyricBundle> {
        self.active_dossier
            .as_ref()
            .and_then(|d| d.lyrics.get(self.active_lyric_idx).or_else(|| d.lyrics.first()))
    }

    pub fn active_lyric_line_index(&self) -> Option<usize> {
        let bundle = self.current_lyric_bundle()?;
        if !bundle.synced {
            return None;
        }
        let adjusted = (self.elapsed_ms as i64 + self.lyric_offset_ms).max(0) as u64;
        let mut active = None;
        for (idx, line) in bundle.lines.iter().enumerate() {
            if let Some(t) = line.time_ms {
                if t <= adjusted {
                    active = Some(idx);
                }
            }
        }
        active
    }

    pub fn trigger_search(&mut self, query: String) {
        let trimmed = query.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        self.search_input = trimmed.clone();
        self.search_loading = true;
        self.search_selected = 0;
        self.active_tab = ActiveTab::Search;
        self.status_message = format!("正在检索 [{label}] : {trimmed} ...", label = self.active_source_label());

        let Some(client) = self.client.clone() else {
            return;
        };
        let providers = self.selected_sources.clone();
        let tx = self.tx.clone();
        tokio::spawn(async move {
            let res = client.search(&trimmed, &providers).await;
            let _ = tx.send(AppEvent::SearchCompleted { res });
        });
    }

    pub fn load_dossier_and_cover(&mut self, track: &CanonicalTrack, refresh: bool) {
        self.dossier_loading = true;
        self.active_lyric_idx = 0;
        self.comment_scroll = 0;
        self.lyric_offset_ms = 0;

        let Some(client) = self.client.clone() else {
            return;
        };
        let track_clone = track.clone();
        let enrich = if self.enrich_all { "all" } else { "source-only" };
        let tx = self.tx.clone();
        let need_cover = self.art_track_id.as_deref() != Some(&track.canonical_id);

        tokio::spawn(async move {
            let canonical_id = track_clone.canonical_id.clone();
            let dos_res = client.get_dossier(&track_clone, refresh, enrich).await;
            let cover_candidate = dos_res
                .as_ref()
                .ok()
                .and_then(|d| d.track.cover_url.clone())
                .or_else(|| track_clone.cover_url.clone());

            let _ = tx.send(AppEvent::DossierCompleted {
                canonical_id: canonical_id.clone(),
                res: dos_res,
            });

            if need_cover {
                if let Some(url) = cover_candidate {
                    let bytes_res = client
                        .fetch_cover_bytes(&url)
                        .await
                        .and_then(|b| AlbumArtGrid::from_bytes(&b));
                    let _ = tx.send(AppEvent::CoverLoaded {
                        canonical_id,
                        res: bytes_res,
                    });
                }
            }
        });
    }

    pub fn play_track(&mut self, track: CanonicalTrack, preferred_provider: Option<&str>) {
        // Ensure in queue
        let q_idx = if let Some(pos) = self
            .queue
            .iter()
            .position(|t| t.canonical_id == track.canonical_id)
        {
            pos
        } else {
            self.queue.push(track.clone());
            self.queue.len() - 1
        };
        self.current_queue_idx = Some(q_idx);
        self.queue_selected = q_idx;
        self.current_track = Some(track.clone());
        self.elapsed_ms = 0;
        self.duration_ms = track.duration_ms.unwrap_or(0);
        self.load_dossier_and_cover(&track, false);

        if let (Some(mpv), Some(client)) = (&self.mpv, &self.client) {
            match mpv.resolve_playable(&track, preferred_provider, &client.base_url) {
                Ok((variant, url)) => {
                    let prov = variant.provider.clone();
                    let qual = crate::models::playback_kind_label(variant);
                    self.current_source_provider = Some(prov.clone());
                    self.current_quality = Some(qual.clone());
                    self.play_state = PlayState::Playing;
                    self.status_message = format!(
                        "正在播放: {} [{} · {}]",
                        track.title,
                        provider_short_label(&prov),
                        qual
                    );

                    // Spawn mpv loadfile + record history
                    let tx = self.tx.clone();
                    let client_c = client.clone();
                    let track_c = track.clone();
                    let prov_c = prov.clone();
                    tokio::spawn(async move {
                        let _ = client_c.record_history(&track_c, &prov_c).await;
                    });

                    // Send IPC command using a detached handle via tokio::task::block_in_place
                    let load_res = tokio::task::block_in_place(|| {
                        tokio::runtime::Handle::current().block_on(mpv.load_url(&url))
                    });
                    if let Err(err) = load_res {
                        self.play_state = PlayState::Stopped;
                        let _ = tx.send(AppEvent::StatusNotice(err));
                    }
                }
                Err(msg) => {
                    self.current_source_provider =
                        track.sources.first().map(|s| s.provider.clone());
                    self.current_quality = Some("不可直出".to_string());
                    self.play_state = PlayState::Stopped;
                    self.status_message = msg;
                }
            }
        }
    }

    pub fn play_next(&mut self) {
        if self.queue.is_empty() {
            return;
        }
        let next_idx = if self.random && self.queue.len() > 1 {
            let cur = self.current_queue_idx.unwrap_or(0);
            (cur + (self.elapsed_ms as usize % (self.queue.len() - 1)) + 1) % self.queue.len()
        } else if let Some(cur) = self.current_queue_idx {
            if cur + 1 < self.queue.len() {
                cur + 1
            } else if self.repeat {
                0
            } else {
                self.play_state = PlayState::Stopped;
                return;
            }
        } else {
            0
        };
        let track = self.queue[next_idx].clone();
        self.play_track(track, None);
    }

    pub fn play_prev(&mut self) {
        if self.queue.is_empty() {
            return;
        }
        let prev_idx = match self.current_queue_idx {
            Some(0) | None => self.queue.len() - 1,
            Some(i) => i - 1,
        };
        let track = self.queue[prev_idx].clone();
        self.play_track(track, None);
    }

    pub fn update_playback_status(&mut self, st: PlaybackStatus) {
        if self.current_track.is_none() {
            return;
        }
        if st.eof_reached && self.play_state == PlayState::Playing {
            if self.single {
                if let Some(t) = self.current_track.clone() {
                    self.play_track(t, self.current_source_provider.clone().as_deref());
                }
            } else {
                self.play_next();
            }
            return;
        }
        self.play_state = st.state;
        if st.duration_ms > 0 {
            self.duration_ms = st.duration_ms;
        }
        if st.position_ms > 0 || self.play_state != PlayState::Stopped {
            self.elapsed_ms = st.position_ms;
        }
    }

    pub fn handle_event(&mut self, ev: AppEvent) {
        match ev {
            AppEvent::ProvidersLoaded(Ok(list)) => {
                self.providers = list;
            }
            AppEvent::ProvidersLoaded(Err(e)) => {
                self.status_message = format!("获取音源失败: {e}");
            }
            AppEvent::SearchCompleted { res } => {
                self.search_loading = false;
                match res {
                    Ok(data) => {
                        let count = data.tracks.len();
                        let ms = data.elapsed_ms;
                        self.search_selected = 0;
                        if let Some(first) = data.tracks.first().cloned() {
                            self.load_dossier_and_cover(&first, false);
                        }
                        self.search_result = Some(data);
                        self.status_message = format!("检索完成: {count} 首 ({ms}ms)");
                    }
                    Err(e) => {
                        self.status_message = format!("检索失败: {e}");
                    }
                }
            }
            AppEvent::DossierCompleted { canonical_id, res } => {
                self.dossier_loading = false;
                if let Ok(dos) = res {
                    if self.current_track.as_ref().map(|t| &t.canonical_id) == Some(&canonical_id)
                    {
                        self.current_track = Some(dos.track.clone());
                    }
                    self.active_dossier = Some(dos);
                }
            }
            AppEvent::CoverLoaded { canonical_id, res } => {
                if let Ok(grid) = res {
                    self.art_track_id = Some(canonical_id);
                    self.album_art = Some(grid);
                }
            }
            AppEvent::SavedLoaded(Ok(items)) => {
                self.saved_ids = items.iter().map(|i| i.track.canonical_id.clone()).collect();
                self.saved_tracks = items;
            }
            AppEvent::LocalLoaded(Ok((records, variants))) => {
                self.local_records = records;
                self.local_tracks = variants
                    .into_iter()
                    .map(|v| CanonicalTrack {
                        canonical_id: format!("loc_{}", v.provider_track_id),
                        title: v.title.clone(),
                        artists: v.artists.clone(),
                        album: v.album.clone(),
                        cover_url: v.cover_url.clone(),
                        duration_ms: v.duration_ms,
                        isrc: v.isrc.clone(),
                        primary_source: v.provider.clone(),
                        sources: vec![v],
                    })
                    .collect();
            }
            AppEvent::LocalScanned(Ok(summary)) => {
                self.status_message = format!(
                    "本地扫描完成: 共 {} 个文件 (新增/更新 {}, 移除 {})",
                    summary.scanned, summary.added_or_updated, summary.removed
                );
                if let Some(client) = self.client.clone() {
                    let tx = self.tx.clone();
                    tokio::spawn(async move {
                        let _ = tx.send(AppEvent::LocalLoaded(client.list_local().await));
                    });
                }
            }
            AppEvent::LocalScanned(Err(e)) => {
                self.status_message = format!("本地扫描失败: {e}");
            }
            AppEvent::PlaylistsLoaded(Ok(list)) => {
                self.playlists = list;
            }
            AppEvent::HistoryLoaded(Ok(list)) => {
                self.history = list;
            }
            AppEvent::BridgeLoaded(Ok(st)) => {
                self.bridge_state = Some(st);
            }
            AppEvent::ProviderTested { id, res } => match res {
                Ok(r) => {
                    let icon = if r.ok { "✓" } else { "✗" };
                    self.status_message = format!(
                        "测试 [{}] {icon}: {}",
                        provider_short_label(&id),
                        r.message
                    );
                }
                Err(e) => {
                    self.status_message = format!("测试 [{}] 异常: {e}", provider_short_label(&id));
                }
            },
            AppEvent::StatusNotice(msg) => {
                self.status_message = msg;
            }
            _ => {}
        }
    }

    pub fn selected_track_in_active_tab(&self) -> Option<CanonicalTrack> {
        match self.active_tab {
            ActiveTab::Queue => self.queue.get(self.queue_selected).cloned(),
            ActiveTab::Search => self
                .search_result
                .as_ref()
                .and_then(|r| r.tracks.get(self.search_selected))
                .cloned(),
            ActiveTab::Library => {
                if self.library_sub_tab == 0 {
                    self.saved_tracks
                        .get(self.library_selected)
                        .map(|s| s.track.clone())
                } else {
                    self.local_tracks.get(self.library_selected).cloned()
                }
            }
            ActiveTab::Playlists => self
                .playlists
                .get(self.playlist_selected)
                .and_then(|p| p.items.as_ref())
                .and_then(|items| items.get(self.playlist_item_selected))
                .map(|item| item.track.clone()),
            _ => self.current_track.clone(),
        }
    }

    pub fn execute_command(&mut self, raw: &str) {
        let cmd = raw.trim().trim_start_matches(':').trim();
        if cmd.is_empty() {
            return;
        }
        let mut parts = cmd.splitn(2, ' ');
        let verb = parts.next().unwrap_or("").to_lowercase();
        let arg = parts.next().unwrap_or("").trim();

        match verb.as_str() {
            "q" | "quit" | "exit" => {
                self.should_quit = true;
            }
            "search" | "s" => {
                self.trigger_search(arg.to_string());
            }
            "source" | "model" | "m" => {
                let mapped = match arg.to_lowercase().as_str() {
                    "qq" | "qqmusic" => Some("qqmusic"),
                    "yt" | "ytmusic" | "youtube" => Some("ytmusic"),
                    "am" | "apple" => Some("apple"),
                    "ne" | "netease" | "163" => Some("netease"),
                    "bili" | "bilibili" => Some("bilibili"),
                    "dz" | "deezer" => Some("deezer"),
                    "sp" | "spotify" => Some("spotify"),
                    "loc" | "local" => Some("local"),
                    "sub" | "subsonic" | "navidrome" => Some("subsonic"),
                    "multi" | "all" => {
                        self.multi_source_mode = true;
                        self.selected_sources = vec![
                            "qqmusic".to_string(),
                            "ytmusic".to_string(),
                            "apple".to_string(),
                            "netease".to_string(),
                            "deezer".to_string(),
                            "local".to_string(),
                        ];
                        self.status_message = "已切换为多源聚合模式".to_string();
                        None
                    }
                    _ => {
                        self.status_message =
                            "未知音源，可选: qq / yt / apple / netease / bilibili / deezer / local / multi"
                                .to_string();
                        None
                    }
                };
                if let Some(id) = mapped {
                    self.multi_source_mode = false;
                    self.selected_sources = vec![id.to_string()];
                    self.status_message =
                        format!("已切换音源模型 -> {}", provider_short_label(id));
                }
            }
            "enrich" => match arg.to_lowercase().as_str() {
                "all" | "on" => {
                    self.enrich_all = true;
                    self.status_message = "资料模式: 自动补全全网歌词/资料".to_string();
                }
                "source-only" | "only" | "off" => {
                    self.enrich_all = false;
                    self.status_message = "资料模式: 仅使用所选音源".to_string();
                }
                _ => {
                    self.status_message = "用法: :enrich all | :enrich source-only".to_string();
                }
            },
            "scan" => {
                self.scan_local_now();
            }
            "vol" => {
                if let Ok(v) = arg.parse::<u8>() {
                    self.set_volume(v);
                }
            }
            _ => {
                self.status_message = format!("未知命令: :{cmd}");
            }
        }
    }

    fn set_volume(&mut self, vol: u8) {
        self.volume = vol.min(100);
        if let Some(mpv) = &self.mpv {
            let v = self.volume;
            tokio::task::block_in_place(|| {
                tokio::runtime::Handle::current().block_on(mpv.set_volume(v));
            });
        }
        self.status_message = format!("音量: {}%", self.volume);
    }

    fn scan_local_now(&mut self) {
        self.status_message = "正在扫描本地音频目录...".to_string();
        if let Some(client) = self.client.clone() {
            let tx = self.tx.clone();
            tokio::spawn(async move {
                let _ = tx.send(AppEvent::LocalScanned(client.scan_local().await));
            });
        }
    }

    fn toggle_save(&mut self, track: CanonicalTrack) {
        let Some(client) = self.client.clone() else {
            return;
        };
        let tx = self.tx.clone();
        let is_saved = self.saved_ids.contains(&track.canonical_id);
        let title = track.title.clone();
        tokio::spawn(async move {
            let res = if is_saved {
                client.delete_saved(&track.canonical_id).await
            } else {
                client.save_track(&track).await
            };
            if res.is_ok() {
                let _ = tx.send(AppEvent::SavedLoaded(client.list_saved().await));
                let _ = tx.send(AppEvent::StatusNotice(if is_saved {
                    format!("已移出收藏: {title}")
                } else {
                    format!("已收藏: {title}")
                }));
            }
        });
    }

    fn toggle_source_in_list(&mut self, id: String, ready: bool) {
        if !ready {
            self.status_message = format!("音源 [{}] 尚未配置凭据", provider_short_label(&id));
            return;
        }
        if !self.multi_source_mode {
            self.selected_sources = vec![id.clone()];
            self.status_message = format!("已选定音源模型: {}", provider_short_label(&id));
        } else if let Some(pos) = self.selected_sources.iter().position(|x| x == &id) {
            if self.selected_sources.len() > 1 {
                self.selected_sources.remove(pos);
            }
        } else {
            self.selected_sources.push(id);
        }
    }

    pub fn handle_key(&mut self, key: KeyEvent) {
        // 1. Handle active text input modes
        match self.input_mode {
            InputMode::Search => {
                match key.code {
                    KeyCode::Esc => {
                        self.input_mode = InputMode::Normal;
                    }
                    KeyCode::Enter => {
                        self.input_mode = InputMode::Normal;
                        let q = self.search_input.clone();
                        self.trigger_search(q);
                    }
                    KeyCode::Backspace => {
                        self.search_input.pop();
                    }
                    KeyCode::Char(c) => {
                        self.search_input.push(c);
                    }
                    _ => {}
                }
                return;
            }
            InputMode::Command => {
                match key.code {
                    KeyCode::Esc => {
                        self.input_mode = InputMode::Normal;
                        self.command_input.clear();
                    }
                    KeyCode::Enter => {
                        let cmd = self.command_input.clone();
                        self.command_input.clear();
                        self.input_mode = InputMode::Normal;
                        self.execute_command(&cmd);
                    }
                    KeyCode::Backspace => {
                        self.command_input.pop();
                    }
                    KeyCode::Char(c) => {
                        self.command_input.push(c);
                    }
                    _ => {}
                }
                return;
            }
            InputMode::NewPlaylist => {
                match key.code {
                    KeyCode::Esc => {
                        self.input_mode = InputMode::Normal;
                        self.new_playlist_input.clear();
                    }
                    KeyCode::Enter => {
                        let name = self.new_playlist_input.trim().to_string();
                        self.new_playlist_input.clear();
                        self.input_mode = InputMode::Normal;
                        if !name.is_empty() {
                            if let Some(client) = self.client.clone() {
                                let tx = self.tx.clone();
                                tokio::spawn(async move {
                                    if client.create_playlist(&name).await.is_ok() {
                                        let _ = tx.send(AppEvent::PlaylistsLoaded(
                                            client.list_playlists().await,
                                        ));
                                    }
                                });
                            }
                        }
                    }
                    KeyCode::Backspace => {
                        self.new_playlist_input.pop();
                    }
                    KeyCode::Char(c) => {
                        self.new_playlist_input.push(c);
                    }
                    _ => {}
                }
                return;
            }
            InputMode::Normal => {}
        }

        // 2. Handle active Modals
        if self.modal != ModalKind::None {
            match self.modal {
                ModalKind::SourcePicker => match key.code {
                    KeyCode::Esc | KeyCode::Char('q') | KeyCode::Char('m') => {
                        self.modal = ModalKind::None;
                    }
                    KeyCode::Char('j') | KeyCode::Down => {
                        let len = self.searchable_providers().len();
                        if len > 0 {
                            self.source_picker_idx = (self.source_picker_idx + 1).min(len - 1);
                        }
                    }
                    KeyCode::Char('k') | KeyCode::Up => {
                        self.source_picker_idx = self.source_picker_idx.saturating_sub(1);
                    }
                    KeyCode::Char(' ') => {
                        self.multi_source_mode = !self.multi_source_mode;
                        if !self.multi_source_mode && self.selected_sources.len() > 1 {
                            self.selected_sources.truncate(1);
                        }
                    }
                    KeyCode::Enter => {
                        let list = self.searchable_providers();
                        if let Some(p) = list.get(self.source_picker_idx) {
                            let id = p.manifest.id.clone();
                            let ready = p.enabled && p.configured;
                            self.toggle_source_in_list(id, ready);
                            if !self.multi_source_mode && ready {
                                self.modal = ModalKind::None;
                            }
                        }
                    }
                    _ => {}
                },
                _ => match key.code {
                    KeyCode::Esc | KeyCode::Char('q') | KeyCode::Enter => {
                        self.modal = ModalKind::None;
                    }
                    _ => {}
                },
            }
            return;
        }

        // 3. Global rmpc Keybindings
        if key.modifiers.contains(KeyModifiers::CONTROL) {
            match key.code {
                KeyCode::Char('c') => {
                    self.should_quit = true;
                    return;
                }
                KeyCode::Char('h') | KeyCode::Left => {
                    self.focused_pane = 0;
                    return;
                }
                KeyCode::Char('l') | KeyCode::Right => {
                    self.focused_pane = 1;
                    return;
                }
                KeyCode::Char('d') => {
                    self.move_selection(8);
                    return;
                }
                KeyCode::Char('u') => {
                    self.move_selection(-8);
                    return;
                }
                _ => {}
            }
        }

        match key.code {
            KeyCode::Char('q') => {
                self.should_quit = true;
            }
            KeyCode::Char('~') | KeyCode::Char('?') => {
                self.modal = ModalKind::Help;
            }
            KeyCode::Char('I') | KeyCode::Char('B') => {
                if let Some(t) = self.selected_track_in_active_tab() {
                    self.load_dossier_and_cover(&t, false);
                }
                self.modal = ModalKind::SongInfo;
            }
            KeyCode::Char('m') => {
                self.modal = ModalKind::SourcePicker;
            }
            KeyCode::Char(':') => {
                self.command_input.clear();
                self.input_mode = InputMode::Command;
            }
            KeyCode::Char('/') | KeyCode::Char('i') => {
                self.active_tab = ActiveTab::Search;
                self.input_mode = InputMode::Search;
            }
            KeyCode::Tab => {
                self.active_tab = self.active_tab.next();
            }
            KeyCode::BackTab => {
                self.active_tab = self.active_tab.prev();
            }
            KeyCode::Char('1') => self.active_tab = ActiveTab::Queue,
            KeyCode::Char('2') => self.active_tab = ActiveTab::Search,
            KeyCode::Char('3') => self.active_tab = ActiveTab::Sources,
            KeyCode::Char('4') => self.active_tab = ActiveTab::Lyrics,
            KeyCode::Char('5') => self.active_tab = ActiveTab::Library,
            KeyCode::Char('6') => self.active_tab = ActiveTab::Playlists,
            KeyCode::Char('7') => self.active_tab = ActiveTab::Bridge,

            // Transport & Volume (rmpc binds)
            KeyCode::Char('p') => {
                if let Some(mpv) = &self.mpv {
                    let next_pause = self.play_state == PlayState::Playing;
                    tokio::task::block_in_place(|| {
                        tokio::runtime::Handle::current().block_on(mpv.set_pause(next_pause));
                    });
                    self.play_state = if next_pause {
                        PlayState::Paused
                    } else {
                        PlayState::Playing
                    };
                }
            }
            KeyCode::Char('s') => {
                if let Some(mpv) = &self.mpv {
                    tokio::task::block_in_place(|| {
                        tokio::runtime::Handle::current().block_on(mpv.stop());
                    });
                }
                self.play_state = PlayState::Stopped;
                self.elapsed_ms = 0;
            }
            KeyCode::Char('>') => self.play_next(),
            KeyCode::Char('<') => self.play_prev(),
            KeyCode::Char('f') => {
                if let Some(mpv) = &self.mpv {
                    tokio::task::block_in_place(|| {
                        tokio::runtime::Handle::current().block_on(mpv.seek_relative(5));
                    });
                }
            }
            KeyCode::Char('b') => {
                if let Some(mpv) = &self.mpv {
                    tokio::task::block_in_place(|| {
                        tokio::runtime::Handle::current().block_on(mpv.seek_relative(-5));
                    });
                }
            }
            KeyCode::Char('.') => self.set_volume(self.volume.saturating_add(5)),
            KeyCode::Char(',') => self.set_volume(self.volume.saturating_sub(5)),
            KeyCode::Char('z') => self.repeat = !self.repeat,
            KeyCode::Char('x') => self.random = !self.random,
            KeyCode::Char('v') => self.single = !self.single,
            KeyCode::Char('o') => {
                let target = self
                    .selected_track_in_active_tab()
                    .or_else(|| self.current_track.clone());
                if let Some(t) = target {
                    if let Some(url) = t.sources.iter().find_map(|s| s.external_url.as_ref()) {
                        open_external_url(url);
                        self.status_message = format!("已在浏览器打开: {url}");
                    }
                }
            }

            // Tab-specific navigation & actions
            KeyCode::Char('j') | KeyCode::Down => self.move_selection(1),
            KeyCode::Char('k') | KeyCode::Up => self.move_selection(-1),
            KeyCode::Char('g') => self.move_selection(-10_000),
            KeyCode::Char('G') => self.move_selection(10_000),
            KeyCode::Char('h') | KeyCode::Left => self.handle_left_right(-1),
            KeyCode::Char('l') | KeyCode::Right => self.handle_left_right(1),
            KeyCode::Char(' ') => self.handle_space(),
            KeyCode::Enter => self.handle_enter(),

            KeyCode::Char('a') => {
                if let Some(t) = self.selected_track_in_active_tab() {
                    if !self.queue.iter().any(|x| x.canonical_id == t.canonical_id) {
                        self.queue.push(t.clone());
                    }
                    self.status_message = format!("已加入队列: {}", t.title);
                }
            }
            KeyCode::Char('A') => {
                if self.active_tab == ActiveTab::Search {
                    if let Some(res) = &self.search_result {
                        for t in &res.tracks {
                            if !self.queue.iter().any(|x| x.canonical_id == t.canonical_id) {
                                self.queue.push(t.clone());
                            }
                        }
                        self.status_message = format!("已全部加入队列 ({} 首)", res.tracks.len());
                    }
                }
            }
            KeyCode::Char('S') => {
                if let Some(t) = self.selected_track_in_active_tab() {
                    self.toggle_save(t);
                }
            }
            KeyCode::Char('P') => {
                if let (Some(t), Some(pl), Some(client)) = (
                    self.selected_track_in_active_tab(),
                    self.playlists.get(self.playlist_selected),
                    self.client.clone(),
                ) {
                    let pl_id = pl.id.clone();
                    let pl_name = pl.name.clone();
                    let title = t.title.clone();
                    let tx = self.tx.clone();
                    tokio::spawn(async move {
                        if client.add_playlist_item(&pl_id, &t).await.is_ok() {
                            let _ = tx.send(AppEvent::PlaylistsLoaded(
                                client.list_playlists().await,
                            ));
                            let _ = tx.send(AppEvent::StatusNotice(format!(
                                "已将 {title} 加入歌单 {pl_name}"
                            )));
                        }
                    });
                }
            }
            KeyCode::Char('U') => self.scan_local_now(),

            // Tab-specific keys
            KeyCode::Char('t') if self.active_tab == ActiveTab::Sources => {
                let list = self.filtered_category_providers();
                if let Some(p) = list.get(self.source_list_idx) {
                    let id = p.manifest.id.clone();
                    if let Some(client) = self.client.clone() {
                        let tx = self.tx.clone();
                        tokio::spawn(async move {
                            let res = client.test_provider(&id).await;
                            let _ = tx.send(AppEvent::ProviderTested { id, res });
                        });
                    }
                }
            }
            KeyCode::Char('e') if self.active_tab == ActiveTab::Sources => {
                self.enrich_all = !self.enrich_all;
                self.status_message = if self.enrich_all {
                    "资料模式: 自动补全全网歌词/资料".to_string()
                } else {
                    "资料模式: 仅使用所选音源".to_string()
                };
            }
            KeyCode::Char('T') if self.active_tab == ActiveTab::Lyrics => {
                self.show_translation = !self.show_translation;
            }
            KeyCode::Char('R') if self.active_tab == ActiveTab::Lyrics => {
                self.show_romaji = !self.show_romaji;
            }
            KeyCode::Char('-') if self.active_tab == ActiveTab::Lyrics => {
                self.lyric_offset_ms -= 200;
            }
            KeyCode::Char('+') | KeyCode::Char('=') if self.active_tab == ActiveTab::Lyrics => {
                self.lyric_offset_ms += 200;
            }
            KeyCode::Char('n') if self.active_tab == ActiveTab::Playlists => {
                self.new_playlist_input.clear();
                self.input_mode = InputMode::NewPlaylist;
            }
            KeyCode::Char('d') => self.handle_delete(false),
            KeyCode::Char('D') => self.handle_delete(true),
            KeyCode::Char('r') if self.active_tab == ActiveTab::Bridge => {
                if let Some(client) = self.client.clone() {
                    let tx = self.tx.clone();
                    tokio::spawn(async move {
                        let _ = tx.send(AppEvent::BridgeLoaded(client.get_bridge_status().await));
                    });
                }
            }
            KeyCode::Char('c') if self.active_tab == ActiveTab::Bridge => {
                if let Some(client) = self.client.clone() {
                    let player = self
                        .bridge_state
                        .as_ref()
                        .and_then(|b| b.active_player.clone());
                    let tx = self.tx.clone();
                    tokio::spawn(async move {
                        let _ = tx.send(AppEvent::BridgeLoaded(
                            client.control_bridge("play-pause", player.as_deref()).await,
                        ));
                    });
                }
            }
            _ => {}
        }
    }

    fn move_selection(&mut self, delta: isize) {
        let step = |cur: usize, len: usize| -> usize {
            if len == 0 {
                return 0;
            }
            (cur as isize + delta).clamp(0, len as isize - 1) as usize
        };

        match self.active_tab {
            ActiveTab::Queue => {
                self.queue_selected = step(self.queue_selected, self.queue.len());
                if let Some(t) = self.queue.get(self.queue_selected).cloned() {
                    self.load_dossier_and_cover(&t, false);
                }
            }
            ActiveTab::Search => {
                let len = self.search_result.as_ref().map(|r| r.tracks.len()).unwrap_or(0);
                self.search_selected = step(self.search_selected, len);
                if let Some(t) = self
                    .search_result
                    .as_ref()
                    .and_then(|r| r.tracks.get(self.search_selected))
                    .cloned()
                {
                    self.load_dossier_and_cover(&t, false);
                }
            }
            ActiveTab::Sources => {
                if self.focused_pane == 0 {
                    self.source_cat_idx =
                        step(self.source_cat_idx, SourceCategoryFilter::ALL.len());
                    self.source_list_idx = 0;
                } else {
                    let len = self.filtered_category_providers().len();
                    self.source_list_idx = step(self.source_list_idx, len);
                }
            }
            ActiveTab::Lyrics => {
                if self.focused_pane == 1 {
                    let len = self
                        .active_dossier
                        .as_ref()
                        .map(|d| d.comments.len())
                        .unwrap_or(0);
                    self.comment_scroll = step(self.comment_scroll, len);
                }
            }
            ActiveTab::Library => {
                let len = if self.library_sub_tab == 0 {
                    self.saved_tracks.len()
                } else {
                    self.local_tracks.len()
                };
                self.library_selected = step(self.library_selected, len);
            }
            ActiveTab::Playlists => {
                if self.focused_pane == 0 {
                    self.playlist_selected = step(self.playlist_selected, self.playlists.len());
                    self.playlist_item_selected = 0;
                } else {
                    let len = self
                        .playlists
                        .get(self.playlist_selected)
                        .and_then(|p| p.items.as_ref())
                        .map(|items| items.len())
                        .unwrap_or(0);
                    self.playlist_item_selected = step(self.playlist_item_selected, len);
                }
            }
            ActiveTab::Bridge => {}
        }
    }

    fn handle_left_right(&mut self, dir: isize) {
        match self.active_tab {
            ActiveTab::Sources => {
                self.focused_pane = if dir < 0 { 0 } else { 1 };
            }
            ActiveTab::Lyrics => {
                let count = self
                    .active_dossier
                    .as_ref()
                    .map(|d| d.lyrics.len())
                    .unwrap_or(0);
                if count > 0 {
                    self.active_lyric_idx = ((self.active_lyric_idx as isize + dir)
                        .rem_euclid(count as isize))
                        as usize;
                }
            }
            ActiveTab::Library => {
                self.library_sub_tab = if dir < 0 { 0 } else { 1 };
                self.library_selected = 0;
            }
            ActiveTab::Playlists => {
                self.focused_pane = if dir < 0 { 0 } else { 1 };
            }
            _ => {}
        }
    }

    fn handle_space(&mut self) {
        if self.active_tab == ActiveTab::Sources {
            self.multi_source_mode = !self.multi_source_mode;
            if !self.multi_source_mode && self.selected_sources.len() > 1 {
                self.selected_sources.truncate(1);
            }
            self.status_message = if self.multi_source_mode {
                "音源模式: 多源并发聚合".to_string()
            } else {
                "音源模式: 单源精准模式".to_string()
            };
        }
    }

    fn handle_enter(&mut self) {
        match self.active_tab {
            ActiveTab::Queue => {
                if let Some(t) = self.queue.get(self.queue_selected).cloned() {
                    self.play_track(t, None);
                }
            }
            ActiveTab::Search => {
                if let Some(t) = self
                    .search_result
                    .as_ref()
                    .and_then(|r| r.tracks.get(self.search_selected))
                    .cloned()
                {
                    self.play_track(t, None);
                }
            }
            ActiveTab::Sources => {
                if self.focused_pane == 0 {
                    self.focused_pane = 1;
                } else {
                    let list = self.filtered_category_providers();
                    if let Some(p) = list.get(self.source_list_idx) {
                        let id = p.manifest.id.clone();
                        let ready = p.enabled && p.configured;
                        self.toggle_source_in_list(id, ready);
                    }
                }
            }
            ActiveTab::Library => {
                if let Some(t) = self.selected_track_in_active_tab() {
                    let pref = if self.library_sub_tab == 1 {
                        Some("local")
                    } else {
                        None
                    };
                    self.play_track(t, pref);
                }
            }
            ActiveTab::Playlists => {
                if self.focused_pane == 0 {
                    self.focused_pane = 1;
                } else if let Some(t) = self.selected_track_in_active_tab() {
                    self.play_track(t, None);
                }
            }
            ActiveTab::Bridge => {
                if let Some(st) = &self.bridge_state {
                    if let Some(title) = &st.title {
                        let q = format!("{} {}", title, st.artist.as_deref().unwrap_or(""))
                            .trim()
                            .to_string();
                        self.trigger_search(q);
                    }
                }
            }
            _ => {}
        }
    }

    fn handle_delete(&mut self, all: bool) {
        match self.active_tab {
            ActiveTab::Queue => {
                if all {
                    self.queue.clear();
                    self.queue_selected = 0;
                    self.current_queue_idx = None;
                } else if self.queue_selected < self.queue.len() {
                    self.queue.remove(self.queue_selected);
                    if self.queue_selected >= self.queue.len() && !self.queue.is_empty() {
                        self.queue_selected = self.queue.len() - 1;
                    }
                }
            }
            ActiveTab::Playlists => {
                if all {
                    if let Some(pl) = self.playlists.get(self.playlist_selected) {
                        let id = pl.id.clone();
                        if let Some(client) = self.client.clone() {
                            let tx = self.tx.clone();
                            tokio::spawn(async move {
                                if client.delete_playlist(&id).await.is_ok() {
                                    let _ = tx.send(AppEvent::PlaylistsLoaded(
                                        client.list_playlists().await,
                                    ));
                                }
                            });
                        }
                    }
                } else if let Some(pl) = self.playlists.get(self.playlist_selected) {
                    if let Some(item) = pl
                        .items
                        .as_ref()
                        .and_then(|items| items.get(self.playlist_item_selected))
                    {
                        let pl_id = pl.id.clone();
                        let item_id = item.id.clone();
                        if let Some(client) = self.client.clone() {
                            let tx = self.tx.clone();
                            tokio::spawn(async move {
                                if client.remove_playlist_item(&pl_id, &item_id).await.is_ok() {
                                    let _ = tx.send(AppEvent::PlaylistsLoaded(
                                        client.list_playlists().await,
                                    ));
                                }
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }

    pub fn elapsed_and_duration_text(&self) -> String {
        format!(
            "{} / {}",
            format_duration(Some(self.elapsed_ms)),
            format_duration(if self.duration_ms > 0 {
                Some(self.duration_ms)
            } else {
                None
            })
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{LyricLine, TrackDossier};

    fn make_test_app() -> App {
        let (tx, _rx) = mpsc::unbounded_channel();
        App::new(RmpcTheme::default(), None, None, tx)
    }

    #[test]
    fn command_switches_source_enrich_and_volume() {
        let mut app = make_test_app();
        app.execute_command(":source qq");
        assert!(!app.multi_source_mode);
        assert_eq!(app.selected_sources, vec!["qqmusic"]);

        app.execute_command(":source multi");
        assert!(app.multi_source_mode);
        assert!(app.selected_sources.len() >= 4);

        app.execute_command(":enrich source-only");
        assert!(!app.enrich_all);

        app.execute_command(":vol 60");
        assert_eq!(app.volume, 60);
    }

    #[test]
    fn tab_cycling_and_synced_lyric_index_work() {
        let mut app = make_test_app();
        assert_eq!(app.active_tab, ActiveTab::Search);
        app.active_tab = app.active_tab.next();
        assert_eq!(app.active_tab, ActiveTab::Sources);

        app.active_dossier = Some(TrackDossier {
            canonical_id: "m3_1".into(),
            track: CanonicalTrack {
                canonical_id: "m3_1".into(),
                title: "Test".into(),
                artists: vec!["Artist".into()],
                album: None,
                cover_url: None,
                duration_ms: Some(120_000),
                isrc: None,
                primary_source: "netease".into(),
                sources: vec![],
            },
            isrc: None,
            bpm: None,
            musical_key: None,
            replay_gain_db: None,
            release_date: None,
            record_label: None,
            language: None,
            explicit: None,
            listeners: None,
            playcount: None,
            genres: vec![],
            tags: vec![],
            intro: None,
            wiki_summary: None,
            credits: vec![],
            lyrics: vec![LyricBundle {
                id: "ne_1".into(),
                provider: "netease".into(),
                provider_label: "网易云".into(),
                source_track_id: "1".into(),
                synced: true,
                offset_ms: 0,
                has_translation: true,
                has_romaji: false,
                language: None,
                lines: vec![
                    LyricLine {
                        time_ms: Some(1_000),
                        text: "Line 1".into(),
                        translation: Some("第一行".into()),
                        romaji: None,
                    },
                    LyricLine {
                        time_ms: Some(5_000),
                        text: "Line 2".into(),
                        translation: Some("第二行".into()),
                        romaji: None,
                    },
                ],
            }],
            comments: vec![],
            fetched_at: "2026-01-01".into(),
        });

        app.elapsed_ms = 3_500;
        assert_eq!(app.active_lyric_line_index(), Some(0));
        app.elapsed_ms = 6_200;
        assert_eq!(app.active_lyric_line_index(), Some(1));
    }
}
