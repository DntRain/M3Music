use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceVariant {
    pub provider: String,
    pub provider_track_id: String,
    pub title: String,
    pub artists: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    pub playback_kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isrc: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub popularity: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genres: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub explicit: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalTrack {
    pub canonical_id: String,
    pub title: String,
    pub artists: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isrc: Option<String>,
    pub primary_source: String,
    #[serde(default)]
    pub sources: Vec<SourceVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    #[serde(default)]
    pub time_ms: Option<u64>,
    pub text: String,
    #[serde(default)]
    pub translation: Option<String>,
    #[serde(default)]
    pub romaji: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricBundle {
    pub id: String,
    pub provider: String,
    pub provider_label: String,
    pub source_track_id: String,
    pub synced: bool,
    #[serde(default)]
    pub offset_ms: i64,
    #[serde(default)]
    pub has_translation: bool,
    #[serde(default)]
    pub has_romaji: bool,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub lines: Vec<LyricLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackComment {
    pub id: String,
    pub provider: String,
    pub author: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    pub content: String,
    #[serde(default)]
    pub liked_count: u64,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub is_hot: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackCredit {
    pub role: String,
    pub name: String,
    pub provider: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackDossier {
    pub canonical_id: String,
    pub track: CanonicalTrack,
    #[serde(default)]
    pub isrc: Option<String>,
    #[serde(default)]
    pub bpm: Option<f64>,
    #[serde(default)]
    pub musical_key: Option<String>,
    #[serde(default)]
    pub replay_gain_db: Option<f64>,
    #[serde(default)]
    pub release_date: Option<String>,
    #[serde(default)]
    pub record_label: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub explicit: Option<bool>,
    #[serde(default)]
    pub listeners: Option<u64>,
    #[serde(default)]
    pub playcount: Option<u64>,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub intro: Option<String>,
    #[serde(default)]
    pub wiki_summary: Option<String>,
    #[serde(default)]
    pub credits: Vec<TrackCredit>,
    #[serde(default)]
    pub lyrics: Vec<LyricBundle>,
    #[serde(default)]
    pub comments: Vec<TrackComment>,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSearchStatus {
    pub ok: bool,
    pub count: usize,
    pub ms: u64,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedSearchResponse {
    pub query: String,
    #[serde(default)]
    pub tracks: Vec<CanonicalTrack>,
    pub raw_variants_count: usize,
    #[serde(default)]
    pub provider_status: HashMap<String, ProviderSearchStatus>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderManifest {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub category: String,
    #[serde(default)]
    pub capabilities: Vec<String>,
    pub requires_config: bool,
    pub default_enabled: bool,
    pub accent_color: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPublicState {
    pub manifest: ProviderManifest,
    pub enabled: bool,
    pub configured: bool,
    #[serde(default)]
    pub config: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistItem {
    pub id: String,
    pub playlist_id: String,
    pub canonical_id: String,
    pub track: CanonicalTrack,
    pub position: i64,
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub item_count: usize,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub items: Option<Vec<PlaylistItem>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayHistoryEntry {
    pub id: i64,
    pub canonical_id: String,
    pub title: String,
    #[serde(default)]
    pub artists: Vec<String>,
    pub provider: String,
    #[serde(default)]
    pub cover_url: Option<String>,
    pub track: CanonicalTrack,
    pub played_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrackRecord {
    pub id: String,
    pub file_path: String,
    pub title: String,
    #[serde(default)]
    pub artists: Vec<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub bitrate: Option<u64>,
    #[serde(default)]
    pub sample_rate: Option<u64>,
    #[serde(default)]
    pub codec: Option<String>,
    pub has_cover: bool,
    #[serde(default)]
    pub lrc_path: Option<String>,
    pub mtime_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedTrackEntry {
    pub track: CanonicalTrack,
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemMediaState {
    pub available: bool,
    #[serde(default)]
    pub players: Vec<String>,
    #[serde(default)]
    pub active_player: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub art_url: Option<String>,
    #[serde(default)]
    pub length_ms: Option<u64>,
    #[serde(default)]
    pub position_ms: Option<u64>,
    #[serde(default)]
    pub message: Option<String>,
}

pub fn format_duration(ms: Option<u64>) -> String {
    match ms {
        Some(v) if v > 0 => {
            let total_secs = v / 1000;
            let mins = total_secs / 60;
            let secs = total_secs % 60;
            format!("{mins:02}:{secs:02}")
        }
        _ => "--:--".to_string(),
    }
}

pub fn provider_short_label(id: &str) -> &str {
    match id {
        "qqmusic" => "QQ",
        "netease" => "网易云",
        "bilibili" => "B站",
        "ytmusic" => "YT",
        "apple" => "AM",
        "deezer" => "DZ",
        "spotify" => "SP",
        "local" => "本地",
        "subsonic" => "Sub",
        "lrclib" => "LRCLIB",
        "musicbrainz" => "MB",
        "lastfm" => "Last.fm",
        other => other,
    }
}

pub fn playback_kind_label(variant: &SourceVariant) -> String {
    if let Some(q) = &variant.quality_label {
        if !q.is_empty() {
            return q.clone();
        }
    }
    match variant.playback_kind.as_str() {
        "local" => "本地直出".to_string(),
        "direct" => "流媒体直连".to_string(),
        "youtube" => "YT 完整音轨".to_string(),
        "preview" => "30s 试听".to_string(),
        _ => "外链直达".to_string(),
    }
}
