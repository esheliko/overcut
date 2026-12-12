//! Browser binding of the one GPU compositor (`app_render::Compositor`, ADR 0001/0003), M1-023. Thin: layer maths and colour live in `app-render`.
//!
//! Runs in a Worker on a transferred `OffscreenCanvas`. WebGPU is used when the browser has an adapter, else WebGL2 (wgpu's GLES backend); the
//! accumulation format is chosen from the adapter (`AccumFormat::for_adapter`). The preview presents into the canvas; export renders the same
//! frames and reads them back (or captures the canvas): both run the same shader pass, so pixels agree (tested).
//!
//! Per frame: `begin()`, then `add_rgba` / `add_resident` / `add_external` per layer (bottom first; pixels go into persistent GPU slots right away), then `render`.

use app_render::{
    AccumFormat, Compositor, FxHandle, FxUse, Layer, LutHandle, Pixels, OUTPUT_FORMAT,
};
use js_sys::Uint8Array;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;

#[wasm_bindgen(inline_js = "
const ch = new MessageChannel();
const waiting = [];
ch.port1.onmessage = () => waiting.shift()();
export function macrotask() { return new Promise((res) => { waiting.push(res); ch.port2.postMessage(0); }); }
")]
extern "C" {
    /// A promise that resolves on a later turn of the event loop (promise callbacks and GPU completions get to run).
    fn macrotask() -> js_sys::Promise;
}

async fn yield_to_host() {
    let _ = wasm_bindgen_futures::JsFuture::from(macrotask()).await;
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Per-layer transform in sequence units; `params` order: centre x, centre y, scale x, scale y, rotation (radians clockwise), opacity, display rotation (degrees), crop left/top/right/bottom (fractions of the upright picture), flip x, flip y (0/1), blend mode code (`BlendMode::code`).
#[derive(Clone, Copy)]
struct Entry {
    w: u32,
    h: u32,
    /// The 14 placement numbers, then the nesting depth (M4 T2-03).
    p: [f32; 15],
    /// 0 a picture, 1 an adjustment layer, 2 a nested clip's group (M4 T2-03).
    kind: u8,
    /// This layer's effects: `uses[fx.0..fx.0 + fx.1]` (added right after the layer, so contiguous).
    fx: (usize, usize),
    transition: Option<FxUse>,
}

#[wasm_bindgen]
pub struct GpuRenderer {
    /// Kept alive: Dawn drops pending map/copy completions when the instance is gone ("external Instance reference no longer exists").
    _instance: wgpu::Instance,
    surface: wgpu::Surface<'static>,
    canvas: web_sys::OffscreenCanvas,
    config: wgpu::SurfaceConfiguration,
    comp: Compositor,
    backend: &'static str,
    adapter_name: String,
    entries: Vec<Entry>,
    /// Effect uses of the frame being built (EF-20), referenced by `Entry::fx`.
    uses: Vec<FxUse>,
    /// Effects compiled so far, by id (the compositor compiles each once).
    fx_known: Vec<(&'static str, FxHandle)>,
    /// LUTs uploaded with `set_lut` / `set_lut_cube` (format 2), by key, with their dims.
    luts: Vec<(String, LutHandle, u8)>,
    layer_buf: Vec<Layer<'static>>,
    readback: Vec<u8>,
    /// Set when the GPU device is lost (driver reset, GPU process crash; not our own `destroy` on drop). A lost WebGPU device turns every later
    /// call into a silent no-op, so the preview would freeze on its last picture: `render` reports it instead, and the preview restarts on WebGL2.
    lost: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

async fn open(
    canvas: &web_sys::OffscreenCanvas,
    webgpu: bool,
) -> Result<
    (
        wgpu::Instance,
        wgpu::Surface<'static>,
        wgpu::Adapter,
        wgpu::Device,
        wgpu::Queue,
    ),
    String,
> {
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: if webgpu {
            wgpu::Backends::BROWSER_WEBGPU
        } else {
            wgpu::Backends::GL
        },
        ..Default::default()
    });
    // WebGPU: look for an adapter before touching the canvas (a canvas that got a "webgpu" context can never give a WebGL2 one afterwards).
    let probe = if webgpu {
        let a = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                force_fallback_adapter: false,
                compatible_surface: None,
            })
            .await
            .map_err(err)?;
        Some(a)
    } else {
        None
    };
    let surface = instance
        .create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas.clone()))
        .map_err(err)?;
    let adapter = match probe {
        Some(a) => a,
        None => instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                force_fallback_adapter: false,
                compatible_surface: Some(&surface),
            })
            .await
            .map_err(err)?,
    };
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("overcut"),
            required_limits: wgpu::Limits::downlevel_webgl2_defaults()
                .using_resolution(adapter.limits()),
            ..Default::default()
        })
        .await
        .map_err(err)?;
    // Validation errors would otherwise abort the module (wgpu's default handler panics): report them to the console and carry on.
    device.on_uncaptured_error(Box::new(|e| {
        GPU_ERRORS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        web_sys::console::error_1(&JsValue::from_str(&format!("wgpu: {e}")));
    }));
    Ok((instance, surface, adapter, device, queue))
}

/// Uncaptured GPU errors (validation, out of memory) since the module loaded. Reported in `alloc_stats` so a test can assert there were none:
/// a rejected copy or draw is otherwise only a line in a Worker's console.
static GPU_ERRORS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

#[wasm_bindgen]
impl GpuRenderer {
    /// `prefer`: `"auto"` (WebGPU, else WebGL2), `"webgpu"` or `"webgl2"`. Rejects with a plain message when neither can be set up.
    pub async fn create(
        canvas: web_sys::OffscreenCanvas,
        prefer: String,
    ) -> Result<GpuRenderer, String> {
        std::panic::set_hook(Box::new(|info| {
            // The WebGPU self-test runs in a throwaway Worker (named "webgpu-probe") and a failure there is an expected answer ("use WebGL2"), not an
            // engine fault: it is logged at debug level so the console of a phone that simply lacks a WebGPU feature shows no "engine panic" (M5A-27).
            let probe = js_sys::Reflect::get(&js_sys::global(), &JsValue::from_str("name"))
                .ok()
                .and_then(|n| n.as_string())
                .is_some_and(|n| n == "webgpu-probe");
            let line = JsValue::from_str(&format!(
                "{}: {info}",
                if probe {
                    "webgpu self-test failed, using WebGL2"
                } else {
                    "engine panic"
                }
            ));
            if probe {
                web_sys::console::debug_1(&line);
            } else {
                web_sys::console::error_1(&line);
            }
        }));
        let mut last = String::from("no GPU backend was tried");
        let order: &[bool] = match prefer.as_str() {
            "webgpu" => &[true],
            "webgl2" => &[false],
            _ => &[true, false],
        };
        for &webgpu in order {
            // A failed WebGPU attempt may only have looked for an adapter (the canvas is untouched), so the WebGL2 attempt can still use it.
            match open(&canvas, webgpu).await {
                Ok((instance, surface, adapter, device, queue)) => {
                    let caps = surface.get_capabilities(&adapter);
                    if !caps.formats.contains(&OUTPUT_FORMAT) {
                        last = format!("the canvas cannot show {OUTPUT_FORMAT:?}");
                        continue;
                    }
                    let config = wgpu::SurfaceConfiguration {
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                        format: OUTPUT_FORMAT,
                        width: canvas.width().max(1),
                        height: canvas.height().max(1),
                        present_mode: wgpu::PresentMode::AutoVsync,
                        desired_maximum_frame_latency: 2,
                        alpha_mode: wgpu::CompositeAlphaMode::Opaque,
                        view_formats: vec![],
                    };
                    surface.configure(&device, &config);
                    let lost = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                    let flag = lost.clone();
                    device.set_device_lost_callback(move |reason, message| {
                        if reason != wgpu::DeviceLostReason::Destroyed {
                            flag.store(true, std::sync::atomic::Ordering::Relaxed);
                            web_sys::console::error_1(&JsValue::from_str(&format!(
                                "wgpu: GPU device lost ({reason:?}): {message}"
                            )));
                        }
                    });
                    let accum = AccumFormat::for_adapter(&adapter);
                    return Ok(GpuRenderer {
                        _instance: instance,
                        surface,
                        canvas,
                        config,
                        comp: Compositor::new(device, queue, accum),
                        backend: if webgpu { "webgpu" } else { "webgl2" },
                        adapter_name: adapter.get_info().name,
                        entries: Vec::new(),
                        uses: Vec::new(),
                        fx_known: Vec::new(),
                        luts: Vec::new(),
                        layer_buf: Vec::new(),
                        readback: Vec::new(),
                        lost,
                    });
                }
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    /// JSON `{backend, accum, adapter}`.
    pub fn info(&self) -> String {
        format!(
            r#"{{"backend":"{}","accum":"{}","adapter":{}}}"#,
            self.backend,
            match self.comp.accum_format() {
                AccumFormat::Float16 => "float16",
                AccumFormat::Srgb8 => "srgb8",
            },
            serde_json::to_string(&self.adapter_name).unwrap_or_else(|_| "\"\"".into())
        )
    }

    /// JSON of the GPU objects created so far (steady state: unchanged between frames).
    pub fn alloc_stats(&self) -> String {
        let s = self.comp.alloc_stats();
        format!(
            r#"{{"textures":{},"buffers":{},"bind_groups":{},"errors":{}}}"#,
            s.textures,
            s.buffers,
            s.bind_groups,
            GPU_ERRORS.load(std::sync::atomic::Ordering::Relaxed)
        )
    }

    /// Set the canvas (and surface) size in pixels. Cheap when unchanged.
    pub fn resize(&mut self, width: u32, height: u32) {
        let (w, h) = (width.max(1), height.max(1));
        if self.config.width == w && self.config.height == h {
            return;
        }
        self.canvas.set_width(w);
        self.canvas.set_height(h);
        self.config.width = w;
        self.config.height = h;
        self.surface.configure(self.comp.device(), &self.config);
    }

    /// Start a frame: forget the previous layer list (the GPU slots stay).
    pub fn begin(&mut self) {
        self.entries.clear();
        self.uses.clear();
    }

    /// Compiles a built-in effect or transition now (M4 T1-01 "compile on add"), so the first frame that draws it does not pay for the pipeline.
    /// Cheap and harmless when it is already compiled; rejects an unknown id.
    pub fn prepare_effect(&mut self, id: &str) -> Result<(), String> {
        let kind = app_fx::builtin(id)
            .ok_or_else(|| format!("unknown effect `{id}`"))?
            .kind();
        self.effect(id, kind).map(|_| ())
    }

    /// Adds a built-in effect (EF-20, `app_fx::builtins`) to the layer added last, after its other effects. `params`: the first `n` numbers are the
    /// effect's flat value list in UI units (the rest of the array is ignored, so the caller can reuse one array); missing values take the
    /// defaults. `time`: clip-local seconds. Rejects an unknown id, a transition id, or a call before any layer.
    pub fn add_effect(
        &mut self,
        id: &str,
        params: &[f64],
        n: u32,
        time: f64,
    ) -> Result<(), String> {
        let (fx, e) = self.effect(id, app_fx::Kind::Effect)?;
        let last = self
            .entries
            .len()
            .checked_sub(1)
            .ok_or("add a layer before its effects")?;
        let mut u = FxUse::new(fx, [0.0; app_fx::PARAM_FLOATS]);
        e.pack_params(&params[..(n as usize).min(params.len())], &mut u.params);
        u.time = time as f32;
        let entry = &mut self.entries[last];
        if entry.fx.1 == 0 {
            entry.fx.0 = self.uses.len();
        }
        entry.fx.1 += 1;
        self.uses.push(u);
        Ok(())
    }

    /// Uploads a LUT read from a `.cube` or `.3dl` file (`app_fx::parse_lut`) under `key`, replacing the LUT of that key. Effects read it with
    /// [`GpuRenderer::effect_lut`]. Returns `{"dims":3,"size":33,"title":"..."}`; a file that does not parse is an error naming the line.
    pub fn set_lut_cube(&mut self, key: &str, text: &str) -> Result<String, String> {
        let lut = app_fx::parse_lut(text).map_err(err)?;
        self.put_lut(key, &lut);
        Ok(serde_json::json!({"dims": lut.dims, "size": lut.size, "title": lut.title}).to_string())
    }

    /// Uploads LUT data under `key` (curves the UI computes, T1-03): `dims` 3 = a cube of `size`^3 entries (red fastest, then green, then blue),
    /// 1 = `size` entries of red, green, blue, master; 4 numbers per entry.
    pub fn set_lut(&mut self, key: &str, dims: u8, size: u32, data: &[f32]) -> Result<(), String> {
        let lut = app_fx::Lut::new(dims, size, data.to_vec()).map_err(err)?;
        self.put_lut(key, &lut);
        Ok(())
    }

    /// Frees the LUT of `key` (effects that still name it read no LUT).
    pub fn remove_lut(&mut self, key: &str) {
        if let Some(i) = self.luts.iter().position(|(k, _, _)| k == key) {
            let (_, h, _) = self.luts.swap_remove(i);
            self.comp.remove_lut(h);
        }
    }

    /// The effect added last reads the LUT of `key` through its `lut` parameter. Rejects an unknown key, an effect without a `lut` parameter or
    /// with one of other dims, or a call before any effect on the layer added last.
    pub fn effect_lut(&mut self, key: &str) -> Result<(), String> {
        let (_, h, dims) = self
            .luts
            .iter()
            .find(|(k, _, _)| k == key)
            .ok_or_else(|| format!("no LUT `{key}`: set it first"))?;
        let entry = self
            .entries
            .last()
            .ok_or("add a layer and an effect first")?;
        if entry.fx.1 == 0 {
            return Err("add an effect before its LUT".into());
        }
        let u = self.uses.last_mut().ok_or("add an effect before its LUT")?;
        let (id, _) = self
            .fx_known
            .iter()
            .find(|(_, f)| *f == u.fx)
            .ok_or("unknown effect")?;
        let want = app_fx::builtin(id).and_then(|e| e.manifest.lut_dims());
        if want != Some(*dims) {
            return Err(format!("`{id}` has no {dims}D `lut` parameter"));
        }
        u.lut = Some(*h);
        Ok(())
    }

    /// Makes the layer added last the incoming picture of a built-in transition from the layer added before it (EF-20). `progress` 0..1;
    /// `params` / `n` / `time` as in [`GpuRenderer::add_effect`].
    pub fn set_transition(
        &mut self,
        id: &str,
        progress: f64,
        params: &[f64],
        n: u32,
        time: f64,
    ) -> Result<(), String> {
        let (fx, e) = self.effect(id, app_fx::Kind::Transition)?;
        let last = self
            .entries
            .len()
            .checked_sub(1)
            .ok_or("add both layers before their transition")?;
        let mut u = FxUse::new(fx, [0.0; app_fx::PARAM_FLOATS]);
        e.pack_params(&params[..(n as usize).min(params.len())], &mut u.params);
        u.time = time as f32;
        u.progress = progress.clamp(0.0, 1.0) as f32;
        self.entries[last].transition = Some(u);
        Ok(())
    }

    /// Transparent output for the frames rendered next (M4 T2-06): no background, straight alpha out of `read_rgba8` / `render`. Sticks until set again.
    pub fn set_transparent(&mut self, on: bool) {
        self.comp.set_transparent(on);
    }

    /// Preview of a transparent export (M4 T2-06): no background, uncovered pixels as a grey checkerboard (opaque output). Sticks until set again.
    pub fn set_transparent_preview(&mut self, on: bool) {
        self.comp.set_transparent_preview(on);
    }

    /// The project background for the frames rendered next (TL-19): `mode` 0 = black, 1 = flat colour (`r`, `g`, `b`, sRGB 0..=255), 2 = the bottom
    /// layer blurred (`blur` 0..=100), 3 = the bottom layer is the image background (T3-02), blurred into the backdrop and not drawn itself (an image
    /// that fills or fits is an ordinary bottom layer over black: mode 0). Call it every frame, before `render`: it sticks until set again, so preview
    /// and export draw the same pixels.
    pub fn set_background(&mut self, mode: u8, r: u8, g: u8, b: u8, blur: u8) {
        self.comp.set_background(app_model::Background {
            mode: match mode {
                1 => app_model::BackgroundMode::Colour,
                2 => app_model::BackgroundMode::Blur,
                3 => app_model::BackgroundMode::Image,
                _ => app_model::BackgroundMode::Black,
            },
            colour: [r, g, b],
            blur: blur.min(app_model::MAX_BLUR),
            image: None,
            image_fit: app_model::ImageFit::Blur,
        });
    }

    /// Next layer (bottom first) from RGBA bytes (sRGB, straight alpha), `w * h * 4` of them. `key`: the caller's id for exactly these pixels
    /// (a cached title bitmap, M3 W1-05; 0 = none): while the slot keeps them, [`GpuRenderer::add_resident`] draws them again without the bytes.
    pub fn add_rgba(
        &mut self,
        rgba: &[u8],
        w: u32,
        h: u32,
        params: &[f64],
        key: f64,
    ) -> Result<(), String> {
        let e = entry(w, h, params)?;
        if rgba.len() != (w as usize) * (h as usize) * 4 {
            return Err(format!(
                "RGBA layer is {} bytes, expected {}",
                rgba.len(),
                w * h * 4
            ));
        }
        self.comp
            .set_layer_rgba_tagged(self.entries.len(), w, h, rgba, tag(key));
        self.entries.push(e);
        Ok(())
    }

    /// Next layer from the pixels already in its slot: true when the slot still holds the `w` x `h` picture last added with `key`
    /// (non-zero), so no bytes cross over and nothing is uploaded; false (nothing added) when the caller must `add_rgba` it.
    pub fn add_resident(
        &mut self,
        w: u32,
        h: u32,
        params: &[f64],
        key: f64,
    ) -> Result<bool, String> {
        let e = entry(w, h, params)?;
        if !self.comp.layer_holds(self.entries.len(), w, h, tag(key)) {
            return Ok(false);
        }
        self.entries.push(e);
        Ok(true)
    }

    /// Next layer: an adjustment layer (M4 T2-03, `Pixels::Accumulation`): no picture of its own; its effects (added next with `add_effect`)
    /// run on everything drawn below it at its depth (`params[14]`), over the whole output. Without effects it changes nothing.
    pub fn add_adjustment(&mut self, w: u32, h: u32, params: &[f64]) -> Result<(), String> {
        let mut e = entry(w, h, params)?;
        e.kind = 1;
        self.entries.push(e);
        Ok(())
    }

    /// Next layer: a nested clip's picture (M4 T2-03, `Pixels::Group`): the layers added just before it with a greater depth, composited on
    /// their own, placed with `params` like a `w` x `h` picture.
    pub fn add_group(&mut self, w: u32, h: u32, params: &[f64]) -> Result<(), String> {
        let mut e = entry(w, h, params)?;
        e.kind = 2;
        self.entries.push(e);
        Ok(())
    }

    /// Layer pictures uploaded from CPU memory so far (grows with every RGBA layer that was not resident).
    pub fn uploads(&self) -> f64 {
        self.comp.upload_count() as f64
    }

    /// Next layer from a platform image: a WebCodecs `VideoFrame` (imported on the GPU, no CPU copy) or an `ImageBitmap`. (A canvas is not accepted: the WebGL2 backend cannot copy from one; read it with `getImageData` and use `add_rgba`.)
    /// `w` x `h` is the picture's display size; the caller still owns (and closes) the source.
    pub fn add_external(
        &mut self,
        source: JsValue,
        w: u32,
        h: u32,
        params: &[f64],
    ) -> Result<(), String> {
        let e = entry(w, h, params)?;
        let src = if let Some(f) = source.dyn_ref::<web_sys::VideoFrame>() {
            wgpu::ExternalImageSource::VideoFrame(Clone::clone(f))
        } else if let Some(b) = source.dyn_ref::<web_sys::ImageBitmap>() {
            wgpu::ExternalImageSource::ImageBitmap(b.clone())
        } else {
            return Err(
                "unsupported layer source (expected VideoFrame, ImageBitmap or OffscreenCanvas)"
                    .into(),
            );
        };
        let i = self.entries.len();
        let tex = self.comp.layer_texture(i, w, h).clone();
        // The copy is checked against the source's own size, not the layer's: a source that is smaller than the caller said (or already closed, size 0)
        // would make the GPU reject the copy (#209). Copy what both have; the slot keeps its last picture when there is nothing to copy.
        let (sw, sh) = match &src {
            wgpu::ExternalImageSource::VideoFrame(f) => (f.display_width(), f.display_height()),
            wgpu::ExternalImageSource::ImageBitmap(b) => (b.width(), b.height()),
            _ => (w, h),
        };
        let Some((cw, ch)) = app_render::external_copy_extent((w, h), (sw, sh)) else {
            self.entries.push(e);
            return Ok(());
        };
        self.comp.queue().copy_external_image_to_texture(
            &wgpu::CopyExternalImageSourceInfo {
                source: src,
                origin: wgpu::Origin2d::ZERO,
                flip_y: false,
            },
            wgpu::CopyExternalImageDestInfo {
                texture: &tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
                color_space: wgpu::PredefinedColorSpace::Srgb,
                premultiplied_alpha: false,
            },
            wgpu::Extent3d {
                width: cw,
                height: ch,
                depth_or_array_layers: 1,
            },
        );
        self.entries.push(e);
        Ok(())
    }

    /// Composite the layers added since `begin` at `out_w` x `out_h`. Layer geometry is in sequence pixels (`seq_w` x `seq_h`) and scales to the
    /// output. `present` draws into the canvas (preview); otherwise the frame stays in the internal target for `read_rgba8`.
    pub fn render(
        &mut self,
        seq_w: f64,
        seq_h: f64,
        out_w: u32,
        out_h: u32,
        present: bool,
    ) -> Result<(), String> {
        let _ = seq_h;
        if self.lost.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(String::from("GPU device lost"));
        }
        if present {
            self.resize(out_w, out_h);
        }
        let layers = build(
            &self.entries,
            &self.uses,
            std::mem::take(&mut self.layer_buf),
            seq_w,
            out_w,
        );
        let result = if present {
            let frame = match self.surface.get_current_texture() {
                Ok(f) => f,
                Err(_) => {
                    self.surface.configure(self.comp.device(), &self.config);
                    self.surface.get_current_texture().map_err(err)?
                }
            };
            let view = frame.texture.create_view(&Default::default());
            self.comp.render_to_view(out_w, out_h, &layers, &view);
            frame.present();
            Ok(())
        } else {
            self.comp.render(out_w, out_h, &layers);
            Ok(())
        };
        self.layer_buf = recycle(layers);
        result
    }

    /// Composite offscreen and read the frame back as tightly packed RGBA8 (sRGB) into `dest` (a JS `Uint8Array` of `out_w * out_h * 4` bytes that
    /// the caller reuses every frame).
    pub async fn read_rgba8(
        &mut self,
        seq_w: f64,
        seq_h: f64,
        out_w: u32,
        out_h: u32,
        dest: Uint8Array,
    ) -> Result<(), String> {
        let _ = seq_h;
        let layers = build(
            &self.entries,
            &self.uses,
            std::mem::take(&mut self.layer_buf),
            seq_w,
            out_w,
        );
        let mut out = std::mem::take(&mut self.readback);
        let r = self
            .comp
            .read_rgba8_into_with(out_w, out_h, &layers, &mut out, yield_to_host)
            .await;
        self.layer_buf = recycle(layers);
        self.readback = out;
        r.map_err(|_| "GPU readback failed".to_string())?;
        if dest.length() as usize != self.readback.len() {
            return Err(format!(
                "readback buffer is {} bytes, expected {}",
                dest.length(),
                self.readback.len()
            ));
        }
        dest.copy_from(&self.readback);
        Ok(())
    }
}

impl GpuRenderer {
    fn put_lut(&mut self, key: &str, lut: &app_fx::Lut) {
        if let Some(e) = self.luts.iter_mut().find(|(k, _, _)| k == key) {
            self.comp.update_lut(e.1, lut);
            e.2 = lut.dims;
        } else {
            let h = self.comp.create_lut(lut);
            self.luts.push((key.to_string(), h, lut.dims));
        }
    }

    /// The built-in `id` of `kind`, compiled on first use.
    fn effect(
        &mut self,
        id: &str,
        kind: app_fx::Kind,
    ) -> Result<(FxHandle, &'static app_fx::Effect), String> {
        let e = app_fx::builtin(id).ok_or_else(|| format!("unknown effect `{id}`"))?;
        if e.kind() != kind {
            return Err(format!("`{id}` is a {:?}, not a {kind:?}", e.kind()).to_lowercase());
        }
        if let Some((_, h)) = self.fx_known.iter().find(|(k, _)| *k == e.id()) {
            return Ok((*h, e));
        }
        let h = self.comp.register_effect(e);
        self.fx_known.push((e.id(), h));
        Ok((h, e))
    }
}

/// The frame's layers in output pixels, borrowing the effect uses. `buf` is last frame's (empty) list, so its allocation is reused.
fn build<'a>(
    entries: &'a [Entry],
    uses: &'a [FxUse],
    buf: Vec<Layer<'static>>,
    seq_w: f64,
    out_w: u32,
) -> Vec<Layer<'a>> {
    let k = if seq_w > 0.0 {
        out_w as f32 / seq_w as f32
    } else {
        1.0
    };
    let mut v: Vec<Layer<'a>> = buf;
    v.clear();
    for e in entries {
        v.push(Layer {
            width: e.w,
            height: e.h,
            pixels: match e.kind {
                1 => Pixels::Accumulation,
                2 => Pixels::Group,
                _ => Pixels::Resident,
            },
            center: [e.p[0] * k, e.p[1] * k],
            scale: [e.p[2] * k, e.p[3] * k],
            rotation: e.p[4],
            opacity: e.p[5],
            display_rotation: e.p[6].rem_euclid(360.0) as u16,
            crop: [e.p[7], e.p[8], e.p[9], e.p[10]],
            flip: [e.p[11] > 0.5, e.p[12] > 0.5],
            blend: e.p[13] as u32,
            depth: e.p[14].clamp(0.0, 255.0) as u8,
            effects: &uses[e.fx.0..e.fx.0 + e.fx.1],
            transition: e.transition,
        });
    }
    v
}

/// Keep the allocation of the per-frame layer list for the next frame (emptied, so the borrow ends; the in-place collect reuses the buffer).
fn recycle(mut v: Vec<Layer<'_>>) -> Vec<Layer<'static>> {
    v.clear();
    v.into_iter().map(|_| unreachable!("emptied")).collect()
}

/// A JS key (a non-negative whole number below 2^53) as a slot tag; anything else is 0, "no key".
fn tag(key: f64) -> u64 {
    if key.is_finite() && key >= 1.0 {
        key as u64
    } else {
        0
    }
}

fn entry(w: u32, h: u32, p: &[f64]) -> Result<Entry, String> {
    if w == 0 || h == 0 {
        return Err("layer has no pixels".into());
    }
    if p.len() != 14 && p.len() != 15 {
        return Err("layer params must be 14 or 15 numbers".into());
    }
    let mut a = [0f32; 15];
    for (d, s) in a.iter_mut().zip(p) {
        *d = *s as f32;
    }
    Ok(Entry {
        w,
        h,
        p: a,
        kind: 0,
        fx: (0, 0),
        transition: None,
    })
}
