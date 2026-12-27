use ratatui::{
    Frame,
    layout::{Alignment, Constraint, Direction, Layout, Rect},
    style::{Modifier, Style},
    text::{Line, Span},
    widgets::{
        Block, Borders, Cell, Clear, List, ListItem, ListState, Paragraph, Row, Table, TableState,
        Tabs, Wrap,
    },
};

use crate::app::{
    ActiveTab, App, InputMode, ModalKind, SourceCategoryFilter,
};
use crate::models::{
    CanonicalTrack, format_duration, playback_kind_label, provider_short_label,
};
use crate::player::PlayState;
use crate::theme::PROGRESS_SYMBOLS;

pub fn render(frame: &mut Frame, app: &App) {
    let area = frame.area();
    frame.render_widget(
        Block::default().style(Style::default().bg(app.theme.bg).fg(app.theme.fg)),
        area,
    );

    let root = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(2),
            Constraint::Length(3),
            Constraint::Min(1),
            Constraint::Length(1),
        ])
        .split(area);

    render_header(frame, app, root[0]);
    render_tabs(frame, app, root[1]);
    render_tab_content(frame, app, root[2]);
    render_progress_or_cmd(frame, app, root[3]);

    match app.modal {
        ModalKind::Help => render_help_modal(frame, app, area),
        ModalKind::SongInfo => render_song_info_modal(frame, app, area),
        ModalKind::SourcePicker => render_source_picker_modal(frame, app, area),
        ModalKind::None => {}
    }
}

fn render_header(frame: &mut Frame, app: &App, area: Rect) {
    let rows = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Length(1), Constraint::Length(1)])
        .split(area);

    let state_label = match app.play_state {
        PlayState::Playing => "Playing",
        PlayState::Paused => "Paused",
        PlayState::Stopped => "Stopped",
    };

    let title = app
        .current_track
        .as_ref()
        .map(|t| t.title.as_str())
        .unwrap_or("No Song");
    let artist = app
        .current_track
        .as_ref()
        .map(|t| t.artists.join(" / "))
        .unwrap_or_else(|| "Unknown".to_string());
    let album = app
        .current_track
        .as_ref()
        .and_then(|t| t.album.clone())
        .unwrap_or_else(|| "Aoko Music".to_string());

    let src_tag = app
        .current_source_provider
        .as_deref()
        .map(provider_short_label)
        .unwrap_or("Idle");

    // Row 1
    let r1 = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([
            Constraint::Percentage(28),
            Constraint::Percentage(44),
            Constraint::Percentage(28),
        ])
        .split(rows[0]);

    frame.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(
                "[",
                Style::default()
                    .fg(app.theme.gold)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                state_label,
                Style::default()
                    .fg(app.theme.gold)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                "]",
                Style::default()
                    .fg(app.theme.gold)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                format!(" ({src_tag})"),
                Style::default().fg(app.theme.muted),
            ),
        ])),
        r1[0],
    );

    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(
            title,
            Style::default()
                .fg(app.theme.fg)
                .add_modifier(Modifier::BOLD),
        )))
        .alignment(Alignment::Center),
        r1[1],
    );

    frame.render_widget(
        Paragraph::new(Line::from(vec![Span::styled(
            format!("Vol: {:>3}% ", app.volume),
            Style::default().fg(app.theme.accent),
        )]))
        .alignment(Alignment::Right),
        r1[2],
    );

    // Row 2
    let r2 = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([
            Constraint::Percentage(28),
            Constraint::Percentage(44),
            Constraint::Percentage(28),
        ])
        .split(rows[1]);

    let quality_suffix = app
        .current_quality
        .as_deref()
        .map(|q| format!(" ({q})"))
        .unwrap_or_default();

    frame.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(app.elapsed_and_duration_text(), Style::default().fg(app.theme.fg)),
            Span::styled(quality_suffix, Style::default().fg(app.theme.muted)),
        ])),
        r2[0],
    );

    frame.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(
                artist,
                Style::default()
                    .fg(app.theme.gold)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(" - ", Style::default().fg(app.theme.fg)),
            Span::styled(album, Style::default().fg(app.theme.fg)),
        ]))
        .alignment(Alignment::Center),
        r2[1],
    );

    let flag_style = |on: bool| {
        if on {
            Style::default()
                .fg(app.theme.fg)
                .add_modifier(Modifier::BOLD)
        } else {
            Style::default().fg(app.theme.muted)
        }
    };
    let enrich_flag = if app.enrich_all { "All" } else { "Src" };

    frame.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(
                format!("[Model:{}|{enrich_flag}] ", app.active_source_label()),
                Style::default().fg(app.theme.accent),
            ),
            Span::styled("[", Style::default().fg(app.theme.muted)),
            Span::styled("z", flag_style(app.repeat)),
            Span::styled("|", Style::default().fg(app.theme.muted)),
            Span::styled("x", flag_style(app.random)),
            Span::styled("|", Style::default().fg(app.theme.muted)),
            Span::styled("v", flag_style(app.single)),
            Span::styled("] ", Style::default().fg(app.theme.muted)),
        ]))
        .alignment(Alignment::Right),
        r2[2],
    );
}

fn render_tabs(frame: &mut Frame, app: &App, area: Rect) {
    let titles: Vec<Line> = ActiveTab::ALL
        .iter()
        .map(|t| Line::from(format!(" {} ", t.label())))
        .collect();
    let selected = ActiveTab::ALL
        .iter()
        .position(|&t| t == app.active_tab)
        .unwrap_or(0);

    let tabs = Tabs::new(titles)
        .block(
            Block::default()
                .borders(Borders::ALL)
                .border_style(Style::default().fg(app.theme.border))
                .style(Style::default().bg(app.theme.bg)),
        )
        .select(selected)
        .style(Style::default().fg(app.theme.muted))
        .highlight_style(
            Style::default()
                .fg(app.theme.bg)
                .bg(app.theme.accent)
                .add_modifier(Modifier::BOLD),
        )
        .divider(" | ");

    frame.render_widget(tabs, area);
}

fn render_tab_content(frame: &mut Frame, app: &App, area: Rect) {
    match app.active_tab {
        ActiveTab::Queue => render_queue_tab(frame, app, area),
        ActiveTab::Search => render_search_tab(frame, app, area),
        ActiveTab::Sources => render_sources_tab(frame, app, area),
        ActiveTab::Lyrics => render_lyrics_tab(frame, app, area),
        ActiveTab::Library => render_library_tab(frame, app, area),
        ActiveTab::Playlists => render_playlists_tab(frame, app, area),
        ActiveTab::Bridge => render_bridge_tab(frame, app, area),
    }
}

fn pane_block<'a>(app: &App, title: &'a str, focused: bool) -> Block<'a> {
    Block::default()
        .title(format!(" {title} "))
        .borders(Borders::ALL)
        .border_style(Style::default().fg(if focused {
            app.theme.accent
        } else {
            app.theme.border
        }))
        .style(Style::default().bg(app.theme.bg).fg(app.theme.fg))
}

fn render_song_table(
    frame: &mut Frame,
    app: &App,
    area: Rect,
    title: &str,
    tracks: &[CanonicalTrack],
    selected: usize,
    active_canonical_id: Option<&str>,
    focused: bool,
) {
    let block = pane_block(app, title, focused);
    let inner = block.inner(area);
    frame.render_widget(block, area);

    if tracks.is_empty() {
        frame.render_widget(
            Paragraph::new(" (空列表 — 按 `/` 搜索歌曲，或按 `m` 切换音源)")
                .style(Style::default().fg(app.theme.muted)),
            inner,
        );
        return;
    }

    let header = Row::new(vec![
        Cell::from("Artist").style(Style::default().fg(app.theme.gold).add_modifier(Modifier::BOLD)),
        Cell::from("Title").style(Style::default().fg(app.theme.gold).add_modifier(Modifier::BOLD)),
        Cell::from("Album | Sources").style(Style::default().fg(app.theme.gold).add_modifier(Modifier::BOLD)),
        Cell::from("Duration")
            .style(Style::default().fg(app.theme.gold).add_modifier(Modifier::BOLD)),
    ])
    .height(1);

    let rows: Vec<Row> = tracks
        .iter()
        .map(|t| {
            let artists = t.artists.join(" / ");
            let srcs = t
                .sources
                .iter()
                .take(3)
                .map(|s| provider_short_label(&s.provider))
                .collect::<Vec<_>>()
                .join(",");
            let album_src = match &t.album {
                Some(a) if !a.is_empty() => format!("{a} [{srcs}]"),
                _ => format!("[{srcs}]"),
            };
            let is_playing = active_canonical_id == Some(t.canonical_id.as_str());
            let row_style = if is_playing {
                Style::default()
                    .fg(app.theme.bg)
                    .bg(app.theme.accent)
                    .add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(app.theme.fg)
            };

            Row::new(vec![
                Cell::from(artists),
                Cell::from(t.title.clone()),
                Cell::from(album_src),
                Cell::from(Line::from(format_duration(t.duration_ms)).alignment(Alignment::Right)),
            ])
            .style(row_style)
        })
        .collect();

    let table = Table::new(
        rows,
        [
            Constraint::Percentage(20),
            Constraint::Percentage(35),
            Constraint::Percentage(30),
            Constraint::Percentage(15),
        ],
    )
    .header(header)
    .row_highlight_style(
        Style::default()
            .fg(app.theme.accent)
            .add_modifier(Modifier::BOLD),
    )
    .highlight_symbol("▶ ");

    let mut state = TableState::default().with_selected(Some(selected.min(tracks.len() - 1)));
    frame.render_stateful_widget(table, inner, &mut state);
}

// --- TAB 1: QUEUE (rmpc config.ron: 40% Left [3-line Lyrics + AlbumArt] | 60% Right Queue) ---
fn render_queue_tab(frame: &mut Frame, app: &App, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(40), Constraint::Percentage(60)])
        .split(area);

    let left = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Length(5), Constraint::Min(4)])
        .split(cols[0]);

    // Mini Lyrics Pane (matching config.ron Lyrics size 3 + borders = 5)
    let lyric_block = pane_block(app, "Lyrics", false);
    let lyric_inner = lyric_block.inner(left[0]);
    frame.render_widget(lyric_block, left[0]);

    let mut lyric_lines = Vec::new();
    if let Some(bundle) = app.current_lyric_bundle() {
        let active_idx = app.active_lyric_line_index().unwrap_or(0);
        let start = active_idx.saturating_sub(1);
        for (i, line) in bundle.lines.iter().enumerate().skip(start).take(3) {
            let style = if Some(i) == app.active_lyric_line_index() {
                Style::default()
                    .fg(app.theme.accent)
                    .add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(app.theme.muted)
            };
            lyric_lines.push(Line::from(Span::styled(&line.text, style)));
        }
    } else {
        lyric_lines.push(Line::from(Span::styled(
            " 暂无歌词 — 按 `4` 切换全屏歌词与档案",
            Style::default().fg(app.theme.muted),
        )));
    }
    frame.render_widget(Paragraph::new(lyric_lines), lyric_inner);

    // AlbumArt Pane
    let art_block = pane_block(app, "Album Art", false);
    let art_inner = art_block.inner(left[1]);
    frame.render_widget(art_block, left[1]);
    if let Some(grid) = &app.album_art {
        grid.render_into(art_inner, frame.buffer_mut(), app.theme.bg);
    } else {
        frame.render_widget(
            Paragraph::new("\n  [No Album Art]")
                .alignment(Alignment::Center)
                .style(Style::default().fg(app.theme.muted)),
            art_inner,
        );
    }

    // Queue Table
    render_song_table(
        frame,
        app,
        cols[1],
        "Queue",
        &app.queue,
        app.queue_selected,
        app.current_track.as_ref().map(|t| t.canonical_id.as_str()),
        true,
    );
}

// --- TAB 2: SEARCH ---
fn render_search_tab(frame: &mut Frame, app: &App, area: Rect) {
    let rows = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Length(3), Constraint::Min(1)])
        .split(area);

    let mode_tag = if app.input_mode == InputMode::Search {
        "INSERT"
    } else {
        "NORMAL"
    };
    let search_title = format!(
        "Search [{mode_tag}] · Source: {} · 按 `/` 输入, `m` 换源, `Enter` 播放, `a` 入队",
        app.active_source_label()
    );

    let search_box = Paragraph::new(Line::from(vec![
        Span::styled(" > ", Style::default().fg(app.theme.accent)),
        Span::styled(
            if app.search_input.is_empty() && app.input_mode != InputMode::Search {
                "输入歌曲/歌手/专辑/ISRC..."
            } else {
                app.search_input.as_str()
            },
            Style::default().fg(if app.search_input.is_empty() {
                app.theme.muted
            } else {
                app.theme.fg
            }),
        ),
        if app.input_mode == InputMode::Search {
            Span::styled("_", Style::default().fg(app.theme.gold))
        } else {
            Span::raw("")
        },
    ]))
    .block(pane_block(
        app,
        &search_title,
        app.input_mode == InputMode::Search,
    ));
    frame.render_widget(search_box, rows[0]);

    let tracks: &[CanonicalTrack] = app
        .search_result
        .as_ref()
        .map(|r| r.tracks.as_slice())
        .unwrap_or(&[]);
    let table_title = if app.search_loading {
        "Results (正在请求...)".to_string()
    } else if let Some(res) = &app.search_result {
        format!(
            "Results ({} 首 · {} 原始音源 · {}ms)",
            res.tracks.len(),
            res.raw_variants_count,
            res.elapsed_ms
        )
    } else {
        "Results".to_string()
    };

    render_song_table(
        frame,
        app,
        rows[1],
        &table_title,
        tracks,
        app.search_selected,
        app.current_track.as_ref().map(|t| t.canonical_id.as_str()),
        app.input_mode != InputMode::Search,
    );
}

// --- TAB 3: SOURCES (Vendor/Model Selector mirroring T3 Code) ---
fn render_sources_tab(frame: &mut Frame, app: &App, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Length(24), Constraint::Min(20)])
        .split(area);

    // Left: Vendor Category Rail
    let cat_block = pane_block(app, "Categories", app.focused_pane == 0);
    let cat_inner = cat_block.inner(cols[0]);
    frame.render_widget(cat_block, cols[0]);

    let cat_items: Vec<ListItem> = SourceCategoryFilter::ALL
        .iter()
        .map(|c| ListItem::new(format!(" {}", c.label())))
        .collect();
    let cat_list = List::new(cat_items)
        .highlight_style(
            Style::default()
                .fg(app.theme.bg)
                .bg(app.theme.accent)
                .add_modifier(Modifier::BOLD),
        )
        .highlight_symbol("▸");
    let mut cat_state = ListState::default().with_selected(Some(app.source_cat_idx));
    frame.render_stateful_widget(cat_list, cat_inner, &mut cat_state);

    // Right: Source Models List
    let mode_text = if app.multi_source_mode {
        "多选聚合 (Space切单选)"
    } else {
        "单源精准 (Space切多选)"
    };
    let enrich_text = if app.enrich_all {
        "资料:全网补全(e)"
    } else {
        "资料:仅用所选(e)"
    };
    let title = format!("Source Models [{mode_text} | {enrich_text} | t:测试]");
    let list_block = pane_block(app, &title, app.focused_pane == 1);
    let list_inner = list_block.inner(cols[1]);
    frame.render_widget(list_block, cols[1]);

    let filtered = app.filtered_category_providers();
    if filtered.is_empty() {
        return;
    }

    let items: Vec<ListItem> = filtered
        .iter()
        .map(|p| {
            let selected = app.selected_sources.contains(&p.manifest.id);
            let check = if selected { "[✓]" } else { "[ ]" };
            let status = if !p.enabled {
                "停用"
            } else if !p.configured {
                "需配置"
            } else {
                "就绪"
            };
            let caps = p.manifest.capabilities.join(",");
            ListItem::new(Line::from(vec![
                Span::styled(
                    format!(" {check} "),
                    Style::default().fg(if selected {
                        app.theme.accent
                    } else {
                        app.theme.muted
                    }),
                ),
                Span::styled(
                    format!("{:<18}", p.manifest.name),
                    Style::default().fg(app.theme.fg),
                ),
                Span::styled(
                    format!(" [{status}] "),
                    Style::default().fg(if p.enabled && p.configured {
                        app.theme.teal
                    } else {
                        app.theme.gold
                    }),
                ),
                Span::styled(caps, Style::default().fg(app.theme.muted)),
            ]))
        })
        .collect();

    let list_widget = List::new(items).highlight_style(
        Style::default()
            .fg(app.theme.accent)
            .add_modifier(Modifier::BOLD),
    );
    let mut list_state =
        ListState::default().with_selected(Some(app.source_list_idx.min(filtered.len() - 1)));
    frame.render_stateful_widget(list_widget, list_inner, &mut list_state);
}

// --- TAB 4: LYRICS & INFO (52% Lyrics | 48% Dossier + Hot Comments) ---
fn render_lyrics_tab(frame: &mut Frame, app: &App, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(52), Constraint::Percentage(48)])
        .split(area);

    let bundle_label = app
        .current_lyric_bundle()
        .map(|b| b.provider_label.clone())
        .unwrap_or_else(|| "无歌词".to_string());
    let bundle_count = app
        .active_dossier
        .as_ref()
        .map(|d| d.lyrics.len())
        .unwrap_or(0);
    let lyric_title = format!(
        "Lyrics ({}/{}) [{bundle_label}] h/l:换源 T:译 R:罗 +/-:{}ms",
        if bundle_count > 0 {
            app.active_lyric_idx + 1
        } else {
            0
        },
        bundle_count,
        app.lyric_offset_ms
    );

    let lyric_block = pane_block(app, &lyric_title, app.focused_pane == 0);
    let lyric_inner = lyric_block.inner(cols[0]);
    frame.render_widget(lyric_block, cols[0]);

    if let Some(bundle) = app.current_lyric_bundle() {
        let active_idx = app.active_lyric_line_index();
        let height = lyric_inner.height as usize;
        let scroll_start = active_idx
            .unwrap_or(0)
            .saturating_sub(height / 3);

        let mut lines = Vec::new();
        for (i, line) in bundle.lines.iter().enumerate().skip(scroll_start) {
            let is_active = active_idx == Some(i);
            let style = if is_active {
                Style::default()
                    .fg(app.theme.accent)
                    .add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(app.theme.fg)
            };
            lines.push(Line::from(Span::styled(&line.text, style)));
            if app.show_romaji {
                if let Some(r) = &line.romaji {
                    lines.push(Line::from(Span::styled(
                        format!("  {r}"),
                        Style::default().fg(app.theme.purple),
                    )));
                }
            }
            if app.show_translation {
                if let Some(t) = &line.translation {
                    lines.push(Line::from(Span::styled(
                        format!("  {t}"),
                        Style::default().fg(app.theme.muted),
                    )));
                }
            }
        }
        frame.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), lyric_inner);
    } else {
        frame.render_widget(
            Paragraph::new(" 选择或播放一首歌曲以加载多源歌词")
                .style(Style::default().fg(app.theme.muted)),
            lyric_inner,
        );
    }

    // Right split: Dossier (50%) + Hot Comments (50%)
    let right = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Percentage(50), Constraint::Percentage(50)])
        .split(cols[1]);

    let info_block = pane_block(app, "Song Dossier (多维档案)", false);
    let info_inner = info_block.inner(right[0]);
    frame.render_widget(info_block, right[0]);

    if let Some(dos) = &app.active_dossier {
        let mut info_lines = Vec::new();
        if let Some(isrc) = &dos.isrc {
            info_lines.push(Line::from(vec![
                Span::styled(" ISRC: ", Style::default().fg(app.theme.gold)),
                Span::raw(isrc),
            ]));
        }
        if let Some(bpm) = dos.bpm {
            info_lines.push(Line::from(vec![
                Span::styled(" BPM: ", Style::default().fg(app.theme.gold)),
                Span::raw(format!("{bpm}")),
            ]));
        }
        if let Some(label) = &dos.record_label {
            info_lines.push(Line::from(vec![
                Span::styled(" 唱片公司: ", Style::default().fg(app.theme.gold)),
                Span::raw(label),
            ]));
        }
        if let Some(date) = &dos.release_date {
            info_lines.push(Line::from(vec![
                Span::styled(" 发行日期: ", Style::default().fg(app.theme.gold)),
                Span::raw(date),
            ]));
        }
        if let Some(lang) = &dos.language {
            info_lines.push(Line::from(vec![
                Span::styled(" 语种: ", Style::default().fg(app.theme.gold)),
                Span::raw(lang),
            ]));
        }
        if !dos.genres.is_empty() {
            info_lines.push(Line::from(vec![
                Span::styled(" 流派: ", Style::default().fg(app.theme.gold)),
                Span::raw(dos.genres.join(", ")),
            ]));
        }
        let sources_str = dos
            .track
            .sources
            .iter()
            .map(|s| format!("{}({})", provider_short_label(&s.provider), playback_kind_label(s)))
            .collect::<Vec<_>>()
            .join(" | ");
        info_lines.push(Line::from(vec![
            Span::styled(" 音源: ", Style::default().fg(app.theme.gold)),
            Span::styled(sources_str, Style::default().fg(app.theme.accent)),
        ]));
        if !dos.credits.is_empty() {
            let creds = dos
                .credits
                .iter()
                .take(4)
                .map(|c| format!("{}: {}", c.role, c.name))
                .collect::<Vec<_>>()
                .join(" · ");
            info_lines.push(Line::from(vec![
                Span::styled(" 演职员: ", Style::default().fg(app.theme.gold)),
                Span::raw(creds),
            ]));
        }
        if let Some(intro) = dos.intro.as_ref().or(dos.wiki_summary.as_ref()) {
            info_lines.push(Line::from(Span::styled(
                format!(" 简介: {intro}"),
                Style::default().fg(app.theme.muted),
            )));
        }
        frame.render_widget(Paragraph::new(info_lines).wrap(Wrap { trim: true }), info_inner);
    } else {
        frame.render_widget(
            Paragraph::new(" 暂无曲目档案").style(Style::default().fg(app.theme.muted)),
            info_inner,
        );
    }

    let cmt_count = app
        .active_dossier
        .as_ref()
        .map(|d| d.comments.len())
        .unwrap_or(0);
    let cmt_title = format!("Hot Comments ({cmt_count})");
    let cmt_block = pane_block(app, &cmt_title, app.focused_pane == 1);
    let cmt_inner = cmt_block.inner(right[1]);
    frame.render_widget(cmt_block, right[1]);

    if let Some(dos) = &app.active_dossier {
        if dos.comments.is_empty() {
            frame.render_widget(
                Paragraph::new(" 暂无热评").style(Style::default().fg(app.theme.muted)),
                cmt_inner,
            );
        } else {
            let mut lines = Vec::new();
            for c in dos.comments.iter().skip(app.comment_scroll).take(6) {
                lines.push(Line::from(vec![
                    Span::styled(
                        format!(" {} ", c.author),
                        Style::default().fg(app.theme.gold),
                    ),
                    Span::styled(
                        format!("👍 {}", c.liked_count),
                        Style::default().fg(app.theme.accent),
                    ),
                ]));
                lines.push(Line::from(Span::styled(
                    format!("  {}", c.content.replace('\n', " ")),
                    Style::default().fg(app.theme.fg),
                )));
            }
            frame.render_widget(Paragraph::new(lines).wrap(Wrap { trim: true }), cmt_inner);
        }
    }
}

// --- TAB 5: LIBRARY ---
fn render_library_tab(frame: &mut Frame, app: &App, area: Rect) {
    let saved_vec: Vec<CanonicalTrack> = app
        .saved_tracks
        .iter()
        .map(|s| s.track.clone())
        .collect();
    let (title, tracks) = if app.library_sub_tab == 0 {
        (
            format!(
                "Library · Saved Favorites ({}) [h/l 切本地曲库 | S 取消收藏 | U 扫描]",
                saved_vec.len()
            ),
            saved_vec.as_slice(),
        )
    } else {
        (
            format!(
                "Library · Local Files ({}) [h/l 切收藏 | U 扫描本地目录]",
                app.local_tracks.len()
            ),
            app.local_tracks.as_slice(),
        )
    };

    render_song_table(
        frame,
        app,
        area,
        &title,
        tracks,
        app.library_selected,
        app.current_track.as_ref().map(|t| t.canonical_id.as_str()),
        true,
    );
}

// --- TAB 6: PLAYLISTS ---
fn render_playlists_tab(frame: &mut Frame, app: &App, area: Rect) {
    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Percentage(30), Constraint::Percentage(70)])
        .split(area);

    let pl_block = pane_block(
        app,
        "Playlists (n:新建 | D:删歌单)",
        app.focused_pane == 0,
    );
    let pl_inner = pl_block.inner(cols[0]);
    frame.render_widget(pl_block, cols[0]);

    if app.input_mode == InputMode::NewPlaylist {
        let prompt = Paragraph::new(format!(" 新建歌单: {}_", app.new_playlist_input))
            .style(Style::default().fg(app.theme.gold));
        frame.render_widget(prompt, pl_inner);
    } else if app.playlists.is_empty() {
        frame.render_widget(
            Paragraph::new(" 暂无歌单，按 `n` 新建").style(Style::default().fg(app.theme.muted)),
            pl_inner,
        );
    } else {
        let items: Vec<ListItem> = app
            .playlists
            .iter()
            .map(|p| ListItem::new(format!(" {} ({})", p.name, p.item_count)))
            .collect();
        let list = List::new(items)
            .highlight_style(
                Style::default()
                    .fg(app.theme.bg)
                    .bg(app.theme.accent)
                    .add_modifier(Modifier::BOLD),
            )
            .highlight_symbol("▸");
        let mut st = ListState::default()
            .with_selected(Some(app.playlist_selected.min(app.playlists.len() - 1)));
        frame.render_stateful_widget(list, pl_inner, &mut st);
    }

    let tracks: Vec<CanonicalTrack> = app
        .playlists
        .get(app.playlist_selected)
        .and_then(|p| p.items.as_ref())
        .map(|items| items.iter().map(|i| i.track.clone()).collect())
        .unwrap_or_default();

    let right_title = app
        .playlists
        .get(app.playlist_selected)
        .map(|p| format!("Tracks in {} (d:移除)", p.name))
        .unwrap_or_else(|| "Playlist Tracks".to_string());

    render_song_table(
        frame,
        app,
        cols[1],
        &right_title,
        &tracks,
        app.playlist_item_selected,
        app.current_track.as_ref().map(|t| t.canonical_id.as_str()),
        app.focused_pane == 1,
    );
}

// --- TAB 7: BRIDGE ---
fn render_bridge_tab(frame: &mut Frame, app: &App, area: Rect) {
    let block = pane_block(
        app,
        "MPRIS Desktop Player Bridge (r:刷新 | Enter:在 Aoko Music 中搜歌解析)",
        true,
    );
    let inner = block.inner(area);
    frame.render_widget(block, area);

    let mut lines = Vec::new();
    if let Some(st) = &app.bridge_state {
        lines.push(Line::from(vec![
            Span::styled(" 可用状态: ", Style::default().fg(app.theme.gold)),
            Span::raw(if st.available { "MPRIS 已连接" } else { "不可用" }),
        ]));
        if let Some(player) = &st.active_player {
            lines.push(Line::from(vec![
                Span::styled(" 活跃播放器: ", Style::default().fg(app.theme.gold)),
                Span::styled(player, Style::default().fg(app.theme.accent)),
            ]));
        }
        if let Some(title) = &st.title {
            lines.push(Line::from(vec![
                Span::styled(" 正在播放: ", Style::default().fg(app.theme.gold)),
                Span::raw(format!(
                    "{} - {}",
                    title,
                    st.artist.as_deref().unwrap_or("Unknown")
                )),
            ]));
            lines.push(Line::from(Span::styled(
                " 按 Enter 立即在 Aoko Music 搜索此曲并加载多源歌词/热评档案",
                Style::default().fg(app.theme.teal),
            )));
        } else if let Some(msg) = &st.message {
            lines.push(Line::from(Span::styled(
                format!(" {msg}"),
                Style::default().fg(app.theme.muted),
            )));
        }
    } else {
        lines.push(Line::from(Span::styled(
            " 正在探测本机 MPRIS 媒体会话...",
            Style::default().fg(app.theme.muted),
        )));
    }
    frame.render_widget(Paragraph::new(lines).wrap(Wrap { trim: true }), inner);
}

// --- BOTTOM PROGRESS BAR / COMMAND BAR ---
fn render_progress_or_cmd(frame: &mut Frame, app: &App, area: Rect) {
    if app.input_mode == InputMode::Command {
        frame.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(":", Style::default().fg(app.theme.gold)),
                Span::styled(&app.command_input, Style::default().fg(app.theme.fg)),
                Span::styled("_", Style::default().fg(app.theme.accent)),
            ]))
            .style(Style::default().bg(app.theme.bg)),
            area,
        );
        return;
    }

    let ratio = if app.duration_ms > 0 {
        (app.elapsed_ms as f64 / app.duration_ms as f64).clamp(0.0, 1.0)
    } else {
        0.0
    };

    let cols = Layout::default()
        .direction(Direction::Horizontal)
        .constraints([Constraint::Min(20), Constraint::Percentage(42)])
        .split(area);

    // rmpc progress_bar symbols: ["[", "-", ">", " ", "]"]
    let bar_w = cols[0].width.saturating_sub(2) as usize;
    let filled = ((bar_w as f64) * ratio).round() as usize;
    let filled = filled.min(bar_w);
    let mut bar_spans = vec![Span::styled(
        PROGRESS_SYMBOLS[0],
        Style::default().fg(app.theme.muted),
    )];
    if filled > 0 {
        let track_chars = PROGRESS_SYMBOLS[1].repeat(filled.saturating_sub(1));
        if !track_chars.is_empty() {
            bar_spans.push(Span::styled(
                track_chars,
                Style::default().fg(app.theme.accent),
            ));
        }
        bar_spans.push(Span::styled(
            PROGRESS_SYMBOLS[2],
            Style::default()
                .fg(app.theme.bg)
                .bg(app.theme.accent),
        ));
    }
    let rem = bar_w.saturating_sub(filled);
    if rem > 0 {
        bar_spans.push(Span::styled(
            PROGRESS_SYMBOLS[3].repeat(rem),
            Style::default().fg(app.theme.track),
        ));
    }
    bar_spans.push(Span::styled(
        PROGRESS_SYMBOLS[4],
        Style::default().fg(app.theme.muted),
    ));

    frame.render_widget(Paragraph::new(Line::from(bar_spans)), cols[0]);
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(
            format!(" {} ", app.status_message),
            Style::default().fg(app.theme.muted),
        )))
        .alignment(Alignment::Right),
        cols[1],
    );
}

fn centered_rect(percent_x: u16, percent_y: u16, area: Rect) -> Rect {
    let vert = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Percentage((100 - percent_y) / 2),
            Constraint::Percentage(percent_y),
            Constraint::Percentage((100 - percent_y) / 2),
        ])
        .split(area);
    Layout::default()
        .direction(Direction::Horizontal)
        .constraints([
            Constraint::Percentage((100 - percent_x) / 2),
            Constraint::Percentage(percent_x),
            Constraint::Percentage((100 - percent_x) / 2),
        ])
        .split(vert[1])[1]
}

fn render_help_modal(frame: &mut Frame, app: &App, area: Rect) {
    let box_area = centered_rect(70, 72, area);
    frame.render_widget(Clear, box_area);
    let block = Block::default()
        .title(" Aoko Music 快捷键说明 (Esc 关闭) ")
        .borders(Borders::ALL)
        .border_style(Style::default().fg(app.theme.accent))
        .style(Style::default().bg(app.theme.modal_bg).fg(app.theme.fg));
    let inner = block.inner(box_area);
    frame.render_widget(block, box_area);

    let help = [
        "1-7 / Tab / Shift+Tab : 切换 Queue / Search / Sources / Lyrics&Info / Library / Playlists / Bridge",
        "/ 或 i                : 跳转到 Search 并输入关键词",
        "m                     : 全局弹出音源模型选择器 (单源 / 多源切换)",
        ":                     : 命令模式 (:search xxx | :source qq|yt|apple|netease|multi | :enrich all|source-only | :scan | :vol 80 | :q)",
        "p / s / > / <         : 播放暂停 / 停止 / 下一首 / 上一首 (mpv IPC)",
        "f / b / . / ,         : 快进 5s / 后退 5s / 音量 +5% / 音量 -5%",
        "z / x / v             : 列表循环 / 随机 / 单曲循环",
        "j / k / g / G / Enter : 上下移动 / 置顶 / 置底 / 播放或确认",
        "a / A / S / d / D     : 加入队列 / 全部入队 / 收藏 / 移除 / 清空",
        "I 或 B / o            : 查看当前曲目多维档案弹窗 / 用浏览器打开原平台",
    ];
    let lines: Vec<Line> = help
        .iter()
        .map(|l| Line::from(format!(" {l}")))
        .collect();
    frame.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), inner);
}

fn render_song_info_modal(frame: &mut Frame, app: &App, area: Rect) {
    let box_area = centered_rect(66, 66, area);
    frame.render_widget(Clear, box_area);
    let block = Block::default()
        .title(" Song Info & Multi-Source Dossier (Esc 关闭) ")
        .borders(Borders::ALL)
        .border_style(Style::default().fg(app.theme.accent))
        .style(Style::default().bg(app.theme.modal_bg).fg(app.theme.fg));
    let inner = block.inner(box_area);
    frame.render_widget(block, box_area);

    let mut lines = Vec::new();
    if let Some(dos) = &app.active_dossier {
        lines.push(Line::from(vec![
            Span::styled(" 标题: ", Style::default().fg(app.theme.gold)),
            Span::raw(&dos.track.title),
        ]));
        lines.push(Line::from(vec![
            Span::styled(" 艺人: ", Style::default().fg(app.theme.gold)),
            Span::raw(dos.track.artists.join(" / ")),
        ]));
        if let Some(isrc) = &dos.isrc {
            lines.push(Line::from(vec![
                Span::styled(" ISRC: ", Style::default().fg(app.theme.gold)),
                Span::raw(isrc),
            ]));
        }
        if let Some(label) = &dos.record_label {
            lines.push(Line::from(vec![
                Span::styled(" 唱片公司: ", Style::default().fg(app.theme.gold)),
                Span::raw(label),
            ]));
        }
        lines.push(Line::from(vec![
            Span::styled(" 匹配歌词源: ", Style::default().fg(app.theme.gold)),
            Span::raw(
                dos.lyrics
                    .iter()
                    .map(|l| l.provider_label.as_str())
                    .collect::<Vec<_>>()
                    .join(" | "),
            ),
        ]));
        if let Some(intro) = dos.intro.as_ref().or(dos.wiki_summary.as_ref()) {
            lines.push(Line::from(""));
            lines.push(Line::from(format!(" {intro}")));
        }
    } else {
        lines.push(Line::from(" 正在加载或暂无曲目档案..."));
    }
    frame.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), inner);
}

fn render_source_picker_modal(frame: &mut Frame, app: &App, area: Rect) {
    let box_area = centered_rect(58, 62, area);
    frame.render_widget(Clear, box_area);
    let mode_text = if app.multi_source_mode {
        "多选"
    } else {
        "单选"
    };
    let block = Block::default()
        .title(format!(
            " Source Model Picker [{mode_text}] (Space切换单/多选 · Enter选中 · Esc关闭) "
        ))
        .borders(Borders::ALL)
        .border_style(Style::default().fg(app.theme.accent))
        .style(Style::default().bg(app.theme.modal_bg).fg(app.theme.fg));
    let inner = block.inner(box_area);
    frame.render_widget(block, box_area);

    let list = app.searchable_providers();
    if list.is_empty() {
        frame.render_widget(Paragraph::new(" 正在加载音源..."), inner);
        return;
    }

    let items: Vec<ListItem> = list
        .iter()
        .map(|p| {
            let selected = app.selected_sources.contains(&p.manifest.id);
            let check = if selected { "[✓]" } else { "[ ]" };
            let status = if !p.enabled {
                "停用"
            } else if !p.configured {
                "需配置"
            } else {
                "就绪"
            };
            ListItem::new(format!(
                " {check} {:<16} [{}] {}",
                p.manifest.name,
                status,
                p.manifest.capabilities.join(",")
            ))
        })
        .collect();

    let w = List::new(items).highlight_style(
        Style::default()
            .fg(app.theme.bg)
            .bg(app.theme.accent)
            .add_modifier(Modifier::BOLD),
    );
    let mut st =
        ListState::default().with_selected(Some(app.source_picker_idx.min(list.len() - 1)));
    frame.render_stateful_widget(w, inner, &mut st);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SourceVariant;
    use crate::theme::RmpcTheme;
    use ratatui::{Terminal, backend::TestBackend};
    use tokio::sync::mpsc;

    #[test]
    fn renders_all_rmpc_tabs_and_modals_without_panic() {
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut app = App::new(RmpcTheme::default(), None, None, tx);
        app.queue.push(CanonicalTrack {
            canonical_id: "m3_1".into(),
            title: "七里香".into(),
            artists: vec!["周杰伦".into()],
            album: Some("七里香".into()),
            cover_url: None,
            duration_ms: Some(299_000),
            isrc: None,
            primary_source: "qqmusic".into(),
            sources: vec![SourceVariant {
                provider: "qqmusic".into(),
                provider_track_id: "004Z8Ihr0JIu5s".into(),
                title: "七里香".into(),
                artists: vec!["周杰伦".into()],
                album: Some("七里香".into()),
                cover_url: None,
                duration_ms: Some(299_000),
                playback_kind: "external".into(),
                stream_url: None,
                preview_url: None,
                video_id: None,
                external_url: None,
                quality_label: None,
                isrc: None,
                popularity: None,
                release_date: None,
                genres: None,
                explicit: None,
            }],
        });
        app.current_track = app.queue.first().cloned();

        for (w, h) in [(120_u16, 36_u16), (80_u16, 24_u16)] {
            for tab in ActiveTab::ALL {
                app.active_tab = tab;
                let backend = TestBackend::new(w, h);
                let mut terminal = Terminal::new(backend).unwrap();
                terminal.draw(|f| render(f, &app)).unwrap();
                let buf_text: String = terminal
                    .backend()
                    .buffer()
                    .content()
                    .iter()
                    .map(|c| c.symbol())
                    .collect();
                assert!(buf_text.contains("Queue"));
            }

            for modal in [ModalKind::Help, ModalKind::SongInfo, ModalKind::SourcePicker] {
                app.modal = modal;
                let backend = TestBackend::new(w, h);
                let mut terminal = Terminal::new(backend).unwrap();
                terminal.draw(|f| render(f, &app)).unwrap();
            }
            app.modal = ModalKind::None;
        }
    }
}
