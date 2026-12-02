mod api;
mod app;
mod art;
mod models;
mod player;
mod theme;
mod ui;

use std::io;
use std::time::Duration;

use crossterm::{
    event::{DisableMouseCapture, EnableMouseCapture, Event, EventStream},
    execute,
    terminal::{EnterAlternateScreen, LeaveAlternateScreen, disable_raw_mode, enable_raw_mode},
};
use ratatui::{
    Terminal,
    backend::{CrosstermBackend, TestBackend},
};
use tokio::sync::mpsc;

use crate::api::M3Client;
use crate::app::{ActiveTab, App, AppEvent};
use crate::art::AlbumArtGrid;
use crate::player::MpvPlayer;
use crate::theme::RmpcTheme;

async fn run_smoke_test() -> Result<(), String> {
    let (client, _server_guard) = M3Client::resolve_or_spawn_server().await?;
    let providers = client.get_providers().await?;
    assert!(!providers.is_empty(), "Expected providers list");

    let search = client.search("七里香", &[]).await?;
    let top = search
        .tracks
        .first()
        .cloned()
        .ok_or_else(|| "Search returned 0 tracks".to_string())?;
    let dossier = client.get_dossier(&top, false, "all").await?;

    let cover_grid = if let Some(url) = dossier.track.cover_url.as_deref() {
        let bytes = client.fetch_cover_bytes(url).await?;
        Some(AlbumArtGrid::from_bytes(&bytes)?)
    } else {
        None
    };

    let (tx, _rx) = mpsc::unbounded_channel();
    let mut app = App::new(RmpcTheme::load_user_or_default(), Some(client), None, tx);
    app.providers = providers;
    app.queue.push(dossier.track.clone());
    app.current_track = Some(dossier.track.clone());
    app.album_art = cover_grid;
    app.active_dossier = Some(dossier);
    app.search_result = Some(search);

    for tab in [ActiveTab::Queue, ActiveTab::Search, ActiveTab::Sources, ActiveTab::Lyrics] {
        app.active_tab = tab;
        let backend = TestBackend::new(120, 36);
        let mut terminal = Terminal::new(backend).map_err(|e| e.to_string())?;
        terminal
            .draw(|f| ui::render(f, &app))
            .map_err(|e| e.to_string())?;
        let text: String = terminal
            .backend()
            .buffer()
            .content()
            .iter()
            .map(|c| c.symbol())
            .collect();
        let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
        assert!(
            compact.contains("七里香"),
            "Expected rendered track title on tab {:?}",
            tab
        );
    }

    println!(
        "[PASS] m3-tui --smoke-test: providers={}, lyrics={}, cover={}",
        app.providers.len(),
        app.active_dossier.as_ref().map(|d| d.lyrics.len()).unwrap_or(0),
        app.album_art.is_some()
    );
    Ok(())
}

struct TerminalGuard;

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        let _ = disable_raw_mode();
        let _ = execute!(io::stdout(), LeaveAlternateScreen, DisableMouseCapture);
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--smoke-test") {
        if let Err(err) = run_smoke_test().await {
            eprintln!("[FAIL] {err}");
            std::process::exit(1);
        }
        return Ok(());
    }

    let (client, _server_guard) = M3Client::resolve_or_spawn_server().await?;
    let mpv = MpvPlayer::spawn();
    let theme = RmpcTheme::load_user_or_default();

    let (tx, mut rx) = mpsc::unbounded_channel::<AppEvent>();
    let mut app = App::new(theme, Some(client), Some(mpv), tx);
    app.bootstrap_async();

    enable_raw_mode()?;
    let mut stdout = io::stdout();
    execute!(stdout, EnterAlternateScreen, EnableMouseCapture)?;
    let _term_guard = TerminalGuard;

    let backend = CrosstermBackend::new(stdout);
    let mut terminal = Terminal::new(backend)?;

    let mut term_events = EventStream::new();
    let mut tick = tokio::time::interval(Duration::from_millis(250));

    loop {
        terminal.draw(|f| ui::render(f, &app))?;
        if app.should_quit {
            break;
        }

        tokio::select! {
            _ = tick.tick() => {
                if let Some(mpv_ref) = &app.mpv {
                    if let Some(st) = mpv_ref.poll_status().await {
                        app.update_playback_status(st);
                    }
                }
            }
            Some(ev) = rx.recv() => {
                app.handle_event(ev);
            }
            maybe_input = tokio_stream::StreamExt::next(&mut term_events) => {
                if let Some(Ok(Event::Key(key))) = maybe_input {
                    app.handle_key(key);
                }
            }
        }
    }

    Ok(())
}
