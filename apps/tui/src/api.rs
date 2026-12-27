use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use serde::Deserialize;

use crate::models::{
    CanonicalTrack, LocalTrackRecord, PlayHistoryEntry, Playlist, ProviderPublicState,
    SavedTrackEntry, SourceVariant, SystemMediaState, TrackDossier, UnifiedSearchResponse,
};

#[derive(Clone)]
pub struct M3Client {
    http: reqwest::Client,
    pub base_url: String,
}

pub struct ServerGuard {
    child: Option<Child>,
}

impl Drop for ServerGuard {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

#[derive(Deserialize)]
struct ProvidersRes {
    providers: Vec<ProviderPublicState>,
}

#[derive(Deserialize)]
struct SavedRes {
    items: Vec<SavedTrackEntry>,
}

#[derive(Deserialize)]
struct LocalRes {
    tracks: Vec<LocalTrackRecord>,
    variants: Vec<SourceVariant>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanLocalRes {
    pub scanned: usize,
    pub added_or_updated: usize,
    pub removed: usize,
}

#[derive(Deserialize)]
struct PlaylistsRes {
    playlists: Vec<Playlist>,
}

#[derive(Deserialize)]
struct PlaylistOneRes {
    playlist: Playlist,
}

#[derive(Deserialize)]
struct HistoryRes {
    items: Vec<PlayHistoryEntry>,
}

#[derive(Deserialize)]
pub struct TestProviderRes {
    pub ok: bool,
    pub message: String,
}

fn find_server_entrypoint() -> Option<PathBuf> {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let candidates = [
        manifest_dir.join("../server/dist/index.js"),
        PathBuf::from("apps/server/dist/index.js"),
        PathBuf::from("../server/dist/index.js"),
    ];
    candidates.into_iter().find(|p| p.exists())
}

impl M3Client {
    pub fn new(base_url: String) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {e}"))?;
        Ok(Self { http, base_url })
    }

    pub async fn check_health(&self) -> bool {
        self.http
            .get(format!("{}/api/health", self.base_url))
            .timeout(Duration::from_millis(900))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
    }

    pub async fn resolve_or_spawn_server() -> Result<(Self, ServerGuard), String> {
        if let Ok(env_url) = std::env::var("M3_SERVER_URL") {
            let trimmed = env_url.trim_end_matches('/').to_string();
            let client = Self::new(trimmed)?;
            if client.check_health().await {
                return Ok((client, ServerGuard { child: None }));
            }
        }

        for port in [3348_u16, 3333_u16] {
            let client = Self::new(format!("http://127.0.0.1:{port}"))?;
            if client.check_health().await {
                return Ok((client, ServerGuard { child: None }));
            }
        }

        let entry = find_server_entrypoint().ok_or_else(|| {
            "找不到 apps/server/dist/index.js，请先在根目录执行 `npm run build`".to_string()
        })?;

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("绑定本地端口失败: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("获取端口失败: {e}"))?
            .port();
        drop(listener);

        let child = Command::new("node")
            .arg(&entry)
            .env("PORT", port.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("无法启动本地 Aoko Music 服务: {e}"))?;

        let guard = ServerGuard { child: Some(child) };
        let client = Self::new(format!("http://127.0.0.1:{port}"))?;

        for _ in 0..40 {
            if client.check_health().await {
                return Ok((client, guard));
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }

        Err("Aoko Music 服务端启动超时".to_string())
    }

    pub async fn get_providers(&self) -> Result<Vec<ProviderPublicState>, String> {
        let res = self
            .http
            .get(format!("{}/api/providers", self.base_url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data: ProvidersRes = res.json().await.map_err(|e| e.to_string())?;
        Ok(data.providers)
    }

    pub async fn test_provider(&self, id: &str) -> Result<TestProviderRes, String> {
        let res = self
            .http
            .post(format!("{}/api/providers/{}/test", self.base_url, id))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        res.json().await.map_err(|e| e.to_string())
    }

    pub async fn search(
        &self,
        query: &str,
        providers: &[String],
    ) -> Result<UnifiedSearchResponse, String> {
        let mut req = self
            .http
            .get(format!("{}/api/search", self.base_url))
            .query(&[("q", query), ("limit", "10")]);
        if !providers.is_empty() {
            req = req.query(&[("providers", providers.join(","))]);
        }
        let res = req.send().await.map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("HTTP {}", res.status()));
        }
        res.json().await.map_err(|e| e.to_string())
    }

    pub async fn get_dossier(
        &self,
        track: &CanonicalTrack,
        refresh: bool,
        enrich_mode: &str,
    ) -> Result<TrackDossier, String> {
        let res = self
            .http
            .post(format!("{}/api/dossier", self.base_url))
            .json(&serde_json::json!({
                "track": track,
                "refresh": refresh,
                "enrichMode": enrich_mode,
            }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("HTTP {}", res.status()));
        }
        res.json().await.map_err(|e| e.to_string())
    }

    pub async fn list_saved(&self) -> Result<Vec<SavedTrackEntry>, String> {
        let res = self
            .http
            .get(format!("{}/api/library/saved", self.base_url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data: SavedRes = res.json().await.map_err(|e| e.to_string())?;
        Ok(data.items)
    }

    pub async fn save_track(&self, track: &CanonicalTrack) -> Result<(), String> {
        self.http
            .post(format!("{}/api/library/saved", self.base_url))
            .json(&serde_json::json!({ "track": track }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn delete_saved(&self, canonical_id: &str) -> Result<(), String> {
        self.http
            .delete(format!(
                "{}/api/library/saved/{}",
                self.base_url, canonical_id
            ))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn list_local(
        &self,
    ) -> Result<(Vec<LocalTrackRecord>, Vec<SourceVariant>), String> {
        let res = self
            .http
            .get(format!("{}/api/local/tracks", self.base_url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data: LocalRes = res.json().await.map_err(|e| e.to_string())?;
        Ok((data.tracks, data.variants))
    }

    pub async fn scan_local(&self) -> Result<ScanLocalRes, String> {
        let res = self
            .http
            .post(format!("{}/api/local/scan", self.base_url))
            .json(&serde_json::json!({}))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        res.json().await.map_err(|e| e.to_string())
    }

    pub async fn list_playlists(&self) -> Result<Vec<Playlist>, String> {
        let res = self
            .http
            .get(format!("{}/api/playlists?includeItems=1", self.base_url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data: PlaylistsRes = res.json().await.map_err(|e| e.to_string())?;
        Ok(data.playlists)
    }

    pub async fn create_playlist(&self, name: &str) -> Result<Playlist, String> {
        let res = self
            .http
            .post(format!("{}/api/playlists", self.base_url))
            .json(&serde_json::json!({ "name": name }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data: PlaylistOneRes = res.json().await.map_err(|e| e.to_string())?;
        Ok(data.playlist)
    }

    pub async fn delete_playlist(&self, id: &str) -> Result<(), String> {
        self.http
            .delete(format!("{}/api/playlists/{}", self.base_url, id))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn add_playlist_item(
        &self,
        playlist_id: &str,
        track: &CanonicalTrack,
    ) -> Result<(), String> {
        self.http
            .post(format!(
                "{}/api/playlists/{}/items",
                self.base_url, playlist_id
            ))
            .json(&serde_json::json!({ "track": track }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn remove_playlist_item(
        &self,
        playlist_id: &str,
        item_id: &str,
    ) -> Result<(), String> {
        self.http
            .delete(format!(
                "{}/api/playlists/{}/items/{}",
                self.base_url, playlist_id, item_id
            ))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn list_history(&self) -> Result<Vec<PlayHistoryEntry>, String> {
        let res = self
            .http
            .get(format!("{}/api/history?limit=60", self.base_url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data: HistoryRes = res.json().await.map_err(|e| e.to_string())?;
        Ok(data.items)
    }

    pub async fn record_history(
        &self,
        track: &CanonicalTrack,
        provider: &str,
    ) -> Result<(), String> {
        self.http
            .post(format!("{}/api/history", self.base_url))
            .json(&serde_json::json!({ "track": track, "provider": provider }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub async fn get_bridge_status(&self) -> Result<SystemMediaState, String> {
        let res = self
            .http
            .get(format!("{}/api/bridge/status", self.base_url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        res.json().await.map_err(|e| e.to_string())
    }

    pub async fn control_bridge(
        &self,
        action: &str,
        player: Option<&str>,
    ) -> Result<SystemMediaState, String> {
        let res = self
            .http
            .post(format!("{}/api/bridge/control", self.base_url))
            .json(&serde_json::json!({ "action": action, "player": player }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        res.json().await.map_err(|e| e.to_string())
    }

    pub async fn fetch_cover_bytes(&self, cover_url: &str) -> Result<Vec<u8>, String> {
        let res = if cover_url.starts_with("/api/") {
            self.http
                .get(format!("{}{}", self.base_url, cover_url))
                .send()
                .await
        } else {
            self.http
                .get(format!("{}/api/proxy/image", self.base_url))
                .query(&[("url", cover_url)])
                .send()
                .await
        }
        .map_err(|e| e.to_string())?;

        if !res.status().is_success() {
            return Err(format!("Cover HTTP {}", res.status()));
        }
        let bytes = res.bytes().await.map_err(|e| e.to_string())?;
        Ok(bytes.to_vec())
    }
}
