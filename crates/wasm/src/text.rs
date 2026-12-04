//! Browser binding of `app-text` (M3 T1-03/T1-04, `docs/features/text.md`): the compositing Workers (preview, export) turn a text clip into
//! RGBA here and hand it to the compositor like any picture, so both draw the same pixels. Thin: layout and raster live in `app-text`.

use app_model::TextContent;
use app_text::{fonts_needed, render, FontSlot, Fonts};
use wasm_bindgen::prelude::*;

fn content(json: &str) -> Result<TextContent, JsError> {
    let c: TextContent = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    c.validate().map_err(JsError::new)?;
    Ok(c)
}

/// The loaded fonts and the last drawn bitmap's size.
#[wasm_bindgen]
pub struct TextEngine {
    fonts: Fonts,
    last: (u32, u32),
    missing: Vec<FontSlot>,
}

#[wasm_bindgen]
impl TextEngine {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> TextEngine {
        TextEngine {
            fonts: Fonts::new(),
            last: (0, 0),
            missing: Vec::new(),
        }
    }

    /// File name of a font slot (`sans`, `serif`, `display`, `hebrew`, `arabic`, `cjk`), to fetch under the app's `fonts/` folder.
    pub fn font_file(name: &str) -> Option<String> {
        FontSlot::from_name(name).map(|s| s.file().to_string())
    }

    /// Fonts a clip's text needs, as a JSON array of slot names (the typeface first).
    pub fn fonts_needed(content_json: &str) -> Result<String, JsError> {
        let names: Vec<&str> = fonts_needed(&content(content_json)?)
            .into_iter()
            .map(FontSlot::name)
            .collect();
        Ok(serde_json::to_string(&names).unwrap_or_default())
    }

    pub fn add_font(&mut self, name: &str, bytes: Vec<u8>) -> Result<(), JsError> {
        let slot = FontSlot::from_name(name).ok_or_else(|| JsError::new("unknown font"))?;
        self.fonts
            .insert(slot, bytes)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    pub fn has_font(&self, name: &str) -> bool {
        FontSlot::from_name(name).is_some_and(|s| self.fonts.has(s))
    }

    /// Draws a text clip for a `canvas_w` x `canvas_h` sequence at `scale` bitmap pixels per sequence pixel: RGBA (sRGB, straight alpha,
    /// tight); its size is `last_width` x `last_height` (0 x 0: nothing to draw).
    pub fn render(
        &mut self,
        content_json: &str,
        canvas_w: f32,
        canvas_h: f32,
        scale: f32,
    ) -> Result<Vec<u8>, JsError> {
        let b = render(
            &self.fonts,
            &content(content_json)?,
            canvas_w,
            canvas_h,
            scale,
        );
        self.last = (b.width, b.height);
        self.missing = b.layout.missing;
        Ok(b.rgba)
    }

    pub fn last_width(&self) -> u32 {
        self.last.0
    }

    pub fn last_height(&self) -> u32 {
        self.last.1
    }

    /// Fonts the last drawing needed but did not have (JSON array of names): load them and draw again.
    pub fn last_missing(&self) -> String {
        let names: Vec<&str> = self.missing.iter().map(|s| s.name()).collect();
        serde_json::to_string(&names).unwrap_or_default()
    }
}
