use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;

use crate::models::{CanonicalTrack, SourceVariant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlayState {
    Stopped,
    Playing,
    Paused,
}

#[derive(Debug, Clone)]
pub struct PlaybackStatus {
    pub state: PlayState,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub eof_reached: bool,
}

pub struct MpvPlayer {
    child: Option<Child>,
    socket_path: PathBuf,
    pub has_yt_dlp: bool,
    pub available: bool,
}

fn command_exists(bin: &str) -> bool {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            if dir.join(bin).is_file() {
                return true;
            }
        }
    }
    false
}

impl MpvPlayer {
    pub fn spawn() -> Self {
        let socket_path = PathBuf::from(format!("/tmp/m3-tui-mpv-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&socket_path);
        let has_yt_dlp = command_exists("yt-dlp");

        let child = Command::new("mpv")
            .arg("--no-video")
            .arg("--idle=yes")
            .arg("--really-quiet")
            .arg(format!("--input-ipc-server={}", socket_path.display()))
            .arg("--volume=85")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok();

        let available = child.is_some();
        Self {
            child,
            socket_path,
            has_yt_dlp,
            available,
        }
    }

    async fn send_ipc(&self, cmd: Value) -> Option<Value> {
        if !self.available {
            return None;
        }
        let stream = tokio::time::timeout(
            Duration::from_millis(250),
            UnixStream::connect(&self.socket_path),
        )
        .await
        .ok()?
        .ok()?;

        let (read_half, mut write_half) = stream.into_split();
        let payload = format!("{}\n", json!({ "command": cmd }));
        write_half.write_all(payload.as_bytes()).await.ok()?;
        write_half.flush().await.ok()?;

        let mut reader = BufReader::new(read_half);
        let deadline = tokio::time::Instant::now() + Duration::from_millis(250);

        loop {
            let mut line = String::new();
            let remain = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remain.is_zero() {
                return None;
            }
            let read_res = tokio::time::timeout(remain, reader.read_line(&mut line)).await;
            match read_res {
                Ok(Ok(0)) | Err(_) => return None,
                Ok(Ok(_)) => {
                    if let Ok(val) = serde_json::from_str::<Value>(&line) {
                        if val.get("error").is_some() {
                            return Some(val);
                        }
                    }
                }
                Ok(Err(_)) => return None,
            }
        }
    }

    pub async fn load_url(&self, url: &str) -> Result<(), String> {
        if !self.available {
            return Err("未检测到 mpv，无法播放音频".to_string());
        }
        let _ = self.send_ipc(json!(["set_property", "pause", false])).await;
        let res = self.send_ipc(json!(["loadfile", url, "replace"])).await;
        match res {
            Some(v) if v.get("error").and_then(|e| e.as_str()) == Some("success") => Ok(()),
            Some(v) => Err(format!("mpv loadfile error: {v}")),
            None => Err("mpv IPC 暂未就绪，请重试".to_string()),
        }
    }

    pub async fn set_pause(&self, paused: bool) {
        let _ = self.send_ipc(json!(["set_property", "pause", paused])).await;
    }

    pub async fn stop(&self) {
        let _ = self.send_ipc(json!(["stop"])).await;
    }

    pub async fn seek_relative(&self, seconds: i64) {
        let _ = self.send_ipc(json!(["seek", seconds, "relative"])).await;
    }

    pub async fn set_volume(&self, volume: u8) {
        let clamped = volume.min(100);
        let _ = self
            .send_ipc(json!(["set_property", "volume", clamped]))
            .await;
    }

    pub async fn poll_status(&self) -> Option<PlaybackStatus> {
        if !self.available || !self.socket_path.exists() {
            return None;
        }
        let idle = self
            .send_ipc(json!(["get_property", "idle-active"]))
            .await
            .and_then(|v| v.get("data").and_then(|d| d.as_bool()))
            .unwrap_or(true);

        if idle {
            return Some(PlaybackStatus {
                state: PlayState::Stopped,
                position_ms: 0,
                duration_ms: 0,
                eof_reached: false,
            });
        }

        let paused = self
            .send_ipc(json!(["get_property", "pause"]))
            .await
            .and_then(|v| v.get("data").and_then(|d| d.as_bool()))
            .unwrap_or(false);

        let pos_sec = self
            .send_ipc(json!(["get_property", "time-pos"]))
            .await
            .and_then(|v| v.get("data").and_then(|d| d.as_f64()))
            .unwrap_or(0.0);

        let dur_sec = self
            .send_ipc(json!(["get_property", "duration"]))
            .await
            .and_then(|v| v.get("data").and_then(|d| d.as_f64()))
            .unwrap_or(0.0);

        let eof = self
            .send_ipc(json!(["get_property", "eof-reached"]))
            .await
            .and_then(|v| v.get("data").and_then(|d| d.as_bool()))
            .unwrap_or(false);

        Some(PlaybackStatus {
            state: if paused {
                PlayState::Paused
            } else {
                PlayState::Playing
            },
            position_ms: (pos_sec.max(0.0) * 1000.0) as u64,
            duration_ms: (dur_sec.max(0.0) * 1000.0) as u64,
            eof_reached: eof,
        })
    }

    pub fn resolve_playable<'a>(
        &self,
        track: &'a CanonicalTrack,
        preferred_provider: Option<&str>,
        base_url: &str,
    ) -> Result<(&'a SourceVariant, String), String> {
        let mut ordered: Vec<&SourceVariant> = Vec::new();
        if let Some(pref) = preferred_provider {
            if let Some(v) = track.sources.iter().find(|s| s.provider == pref) {
                ordered.push(v);
            }
        }
        for kind in ["local", "direct", "preview", "youtube"] {
            for s in &track.sources {
                if s.playback_kind == kind
                    && !ordered.iter().any(|x| {
                        x.provider == s.provider && x.provider_track_id == s.provider_track_id
                    })
                {
                    ordered.push(s);
                }
            }
        }

        for v in ordered {
            match v.playback_kind.as_str() {
                "local" | "direct" => {
                    if let Some(su) = &v.stream_url {
                        let url = if su.starts_with("http") {
                            su.clone()
                        } else {
                            format!("{base_url}{su}")
                        };
                        return Ok((v, url));
                    }
                }
                "preview" => {
                    if let Some(pu) = &v.preview_url {
                        return Ok((v, pu.clone()));
                    }
                }
                "youtube" if self.has_yt_dlp => {
                    if let Some(vid) = &v.video_id {
                        return Ok((v, format!("https://music.youtube.com/watch?v={vid}")));
                    }
                }
                _ => {}
            }
        }

        if track.sources.iter().any(|s| s.playback_kind == "youtube") && !self.has_yt_dlp {
            return Err(
                "未安装 yt-dlp 且无其他本地/试听流；请按 `o` 在原平台打开，或切换 Apple/Deezer/本地音源"
                    .to_string(),
            );
        }
        Err("当前曲目所选音源无直连音频流，可按 `o` 跳转原平台".to_string())
    }
}

impl Drop for MpvPlayer {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        let _ = std::fs::remove_file(&self.socket_path);
    }
}

pub fn open_external_url(url: &str) {
    let _ = Command::new("xdg-open")
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}
