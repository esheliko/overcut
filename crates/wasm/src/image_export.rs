//! Browser binding of the image export encoders (`app_export::image`, M2-032). Thin: the export worker pushes frames and writes the returned
//! bytes to its file in order; `finish` returns the tail, then `patches` the header bytes to overwrite (an animated WebP's RIFF size).

use app_export::image::{encoder_for, Encoder, FrameRate, ImageSpec, Patch};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct ImageEncoder {
    inner: Box<dyn Encoder>,
    patches: Vec<Patch>,
}

fn js(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
impl ImageEncoder {
    /// `kind`: `gif`, `apng`, `png` (one still), `webp` (animated; frames are WebP stills), `zip` (frames are encoded files named `<stem>_00001.<ext>`).
    #[wasm_bindgen(constructor)]
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        kind: &str,
        width: u32,
        height: u32,
        fps_num: u32,
        fps_den: u32,
        frames: u32,
        loops: u16,
        dither: bool,
        stem: &str,
        ext: &str,
    ) -> Result<ImageEncoder, JsError> {
        let rate = FrameRate::new(fps_num, fps_den).map_err(js)?;
        let inner = encoder_for(&ImageSpec {
            kind,
            width,
            height,
            rate,
            frames,
            loops,
            dither,
            stem,
            ext,
        })
        .map_err(js)?;
        Ok(ImageEncoder {
            inner,
            patches: Vec::new(),
        })
    }

    /// True when `push` takes RGBA pixels, false when it takes an encoded file.
    pub fn rgba(&self) -> bool {
        self.inner.input() == app_export::image::FrameInput::Rgba
    }

    /// Encodes one frame; returns the bytes to append to the file.
    pub fn push(&mut self, frame: &[u8]) -> Result<Vec<u8>, JsError> {
        let mut out = Vec::new();
        self.inner.push(frame, &mut out).map_err(js)?;
        Ok(out)
    }

    /// Ends the file; returns the bytes to append. Then apply `patch_count` / `patch_offset` / `patch_bytes`.
    pub fn finish(&mut self) -> Result<Vec<u8>, JsError> {
        let mut out = Vec::new();
        self.patches = self.inner.finish(&mut out).map_err(js)?;
        Ok(out)
    }

    pub fn patch_count(&self) -> usize {
        self.patches.len()
    }

    pub fn patch_offset(&self, i: usize) -> f64 {
        self.patches.get(i).map_or(0.0, |p| p.offset as f64)
    }

    pub fn patch_bytes(&self, i: usize) -> Vec<u8> {
        self.patches
            .get(i)
            .map(|p| p.bytes.clone())
            .unwrap_or_default()
    }
}

/// One PNG still from RGBA pixels (image sequences and "Save frame").
#[wasm_bindgen(js_name = encodePng)]
pub fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, JsError> {
    let mut e = app_export::image::apng::PngEncoder::still(width, height).map_err(js)?;
    let mut out = Vec::new();
    e.push(rgba, &mut out).map_err(js)?;
    e.finish(&mut out).map_err(js)?;
    Ok(out)
}
