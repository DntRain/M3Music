use image::{RgbaImage, imageops::FilterType};
use ratatui::{
    buffer::Buffer,
    layout::Rect,
    style::{Color, Style},
};

#[derive(Clone)]
pub struct AlbumArtGrid {
    pub img: RgbaImage,
}

impl AlbumArtGrid {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let dyn_img = image::load_from_memory(bytes).map_err(|e| e.to_string())?;
        Ok(Self {
            img: dyn_img.to_rgba8(),
        })
    }

    pub fn render_into(&self, area: Rect, buf: &mut Buffer, bg: Color) {
        if area.width < 2 || area.height < 2 {
            return;
        }

        // Terminal cells are roughly 1:2 width:height, so square art needs cols ≈ rows * 2
        let max_w = area.width as u32;
        let max_h_px = (area.height as u32) * 2;
        let side_w = max_w.min(max_h_px);
        let side_h_px = side_w; // square in pixel coordinates

        let resized = image::imageops::resize(
            &self.img,
            side_w.max(1),
            side_h_px.max(2),
            FilterType::Triangle,
        );

        let term_rows = (side_h_px.div_ceil(2)) as u16;
        let offset_x = area.x + area.width.saturating_sub(side_w as u16) / 2;
        let offset_y = area.y + area.height.saturating_sub(term_rows) / 2;

        for row in 0..term_rows {
            let py_top = (row as u32) * 2;
            let py_bot = py_top + 1;
            let y = offset_y + row;
            if y >= area.y + area.height {
                break;
            }

            for col in 0..(side_w as u16) {
                let x = offset_x + col;
                if x >= area.x + area.width {
                    break;
                }
                let p_top = resized.get_pixel(col as u32, py_top);
                let fg = Color::Rgb(p_top[0], p_top[1], p_top[2]);

                let cell_bg = if py_bot < resized.height() {
                    let p_bot = resized.get_pixel(col as u32, py_bot);
                    Color::Rgb(p_bot[0], p_bot[1], p_bot[2])
                } else {
                    bg
                };

                if let Some(cell) = buf.cell_mut((x, y)) {
                    cell.set_symbol("▀")
                        .set_style(Style::default().fg(fg).bg(cell_bg));
                }
            }
        }
    }
}
