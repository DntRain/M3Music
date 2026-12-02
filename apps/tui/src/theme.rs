use std::fs;
use std::path::PathBuf;

use ratatui::style::Color;

#[derive(Debug, Clone)]
pub struct RmpcTheme {
    pub bg: Color,
    pub fg: Color,
    pub modal_bg: Color,
    pub accent: Color,
    pub gold: Color,
    pub border: Color,
    pub muted: Color,
    pub track: Color,
    #[allow(dead_code)]
    pub error: Color,
    pub teal: Color,
    pub purple: Color,
}

pub const PROGRESS_SYMBOLS: [&str; 5] = ["[", "-", ">", " ", "]"];

impl Default for RmpcTheme {
    fn default() -> Self {
        Self {
            bg: Color::Rgb(0x0e, 0x13, 0x1a),
            fg: Color::Rgb(0xe5, 0xe9, 0xf0),
            modal_bg: Color::Rgb(0x11, 0x18, 0x27),
            accent: Color::Rgb(0x7d, 0xcf, 0xff),
            gold: Color::Rgb(0xf6, 0xc1, 0x77),
            border: Color::Rgb(0x3b, 0x6e, 0xa5),
            muted: Color::Rgb(0x94, 0xa3, 0xb8),
            track: Color::Rgb(0x1a, 0x24, 0x30),
            error: Color::Rgb(0xe4, 0x6a, 0x76),
            teal: Color::Rgb(0x8b, 0xd5, 0xca),
            purple: Color::Rgb(0xc4, 0xa7, 0xe7),
        }
    }
}

pub fn parse_hex_color(raw: &str) -> Option<Color> {
    let trimmed = raw.trim().trim_start_matches('#');
    if trimmed.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&trimmed[0..2], 16).ok()?;
    let g = u8::from_str_radix(&trimmed[2..4], 16).ok()?;
    let b = u8::from_str_radix(&trimmed[4..6], 16).ok()?;
    Some(Color::Rgb(r, g, b))
}

fn extract_ron_hex(content: &str, key: &str) -> Option<Color> {
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix(key) {
            let after_colon = rest.trim_start().strip_prefix(':')?;
            if let Some(hash_idx) = after_colon.find('#') {
                let slice = &after_colon[hash_idx..];
                let end = slice
                    .find(|c: char| !c.is_ascii_hexdigit() && c != '#')
                    .unwrap_or(slice.len());
                if let Some(color) = parse_hex_color(&slice[..end]) {
                    return Some(color);
                }
            }
        }
    }
    None
}

impl RmpcTheme {
    pub fn from_ron_str(content: &str) -> Self {
        let mut theme = Self::default();
        if let Some(c) = extract_ron_hex(content, "background_color") {
            theme.bg = c;
        }
        if let Some(c) = extract_ron_hex(content, "text_color") {
            theme.fg = c;
        }
        if let Some(c) = extract_ron_hex(content, "modal_background_color") {
            theme.modal_bg = c;
        }
        if let Some(c) = extract_ron_hex(content, "borders_style") {
            theme.border = c;
        }
        if let Some(c) = extract_ron_hex(content, "highlight_border_style") {
            theme.accent = c;
        }
        if let Some(c) = extract_ron_hex(content, "preview_label_style") {
            theme.gold = c;
        }
        theme
    }

    pub fn load_user_or_default() -> Self {
        let home = std::env::var_os("HOME");
        if let Some(h) = home {
            let path = PathBuf::from(h).join(".config/rmpc/theme.ron");
            if let Ok(content) = fs::read_to_string(path) {
                return Self::from_ron_str(&content);
            }
        }
        Self::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_default_hex_and_ron_overrides() {
        let def = RmpcTheme::default();
        assert_eq!(def.bg, Color::Rgb(0x0e, 0x13, 0x1a));
        assert_eq!(def.accent, Color::Rgb(0x7d, 0xcf, 0xff));

        let ron = r##"
            (
                background_color: Some("#112233"),
                text_color: Some("#abcdef"),
                highlight_border_style: (fg: "#ff00aa"),
                preview_label_style: (fg: "#deadbe"),
            )
        "##;
        let parsed = RmpcTheme::from_ron_str(ron);
        assert_eq!(parsed.bg, Color::Rgb(0x11, 0x22, 0x33));
        assert_eq!(parsed.fg, Color::Rgb(0xab, 0xcd, 0xef));
        assert_eq!(parsed.accent, Color::Rgb(0xff, 0x00, 0xaa));
        assert_eq!(parsed.gold, Color::Rgb(0xde, 0xad, 0xbe));
        assert_eq!(parsed.border, def.border);
    }
}
