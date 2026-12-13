//! # app-render
//!
//! **Owns**: the GPU compositor on wgpu (WebGPU and WebGL2 in browsers, Vulkan/Metal/DX12 natively), the render graph built from an evaluated frame,
//! linear-light colour management (ADR 0003), preview presentation and export readback.
//!
//! **Rules**: one renderer for every platform; golden-frame tests per backend with a documented tolerance; no per-frame allocation in the hot path;
//! output must be deterministic for export.
//!
//! Status (`M1-021`): [`Compositor`] blends RGBA (sRGB) and YCbCr (BT.709/601, limited/full) layers in linear light and encodes sRGB on output.
//! Everything GPU-side is persistent: after warm-up a frame of unchanged size and layer count allocates no textures, buffers or bind groups
//! ([`Compositor::alloc_stats`] proves it). Readback is async (`map_async`) so it works in browsers. When the adapter cannot render to float
//! targets, the accumulation falls back to 8-bit sRGB ([`AccumFormat::Srgb8`]); see `docs/features/render.md`.

mod colour;
mod fx;

pub use fx::{fx_margin, fx_target_size, FxHandle, FxUse, LutHandle};

pub use colour::{
    linear_to_srgb, rgb_to_yuv, srgb_to_linear, yuv_params, yuv_to_rgb, YuvMatrix, YuvRange,
};

use app_model::{Background, BackgroundMode, ImageFit};
use std::future::Future;
use std::num::NonZeroU64;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};

/// Premultiplied "over": layers, placed effect results and transitions blend into the accumulation with it.
pub(crate) const PREMULTIPLIED: wgpu::BlendState = wgpu::BlendState {
    color: wgpu::BlendComponent {
        src_factor: wgpu::BlendFactor::One,
        dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
        operation: wgpu::BlendOperation::Add,
    },
    alpha: wgpu::BlendComponent {
        src_factor: wgpu::BlendFactor::One,
        dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
        operation: wgpu::BlendOperation::Add,
    },
};

/// Output format: sRGB-encoded 8-bit, written by the shader (not by the hardware) so all backends agree.
pub const OUTPUT_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

/// How layers are accumulated before the sRGB encode.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AccumFormat {
    /// `Rgba16Float` linear light. Best quality; needs float-renderable + blendable support (core on WebGPU and desktop, `EXT_color_buffer_half_float`/`float` on WebGL2).
    Float16,
    /// `Rgba8UnormSrgb`: the hardware decodes on blend and encodes on write, so blending is still linear but every layer rounds to 8-bit sRGB
    /// (about +-0.5 code value per layer, slightly more banding in dark gradients, values above 1.0 clip). Works everywhere.
    Srgb8,
}

impl AccumFormat {
    pub fn texture_format(self) -> wgpu::TextureFormat {
        match self {
            AccumFormat::Float16 => wgpu::TextureFormat::Rgba16Float,
            AccumFormat::Srgb8 => wgpu::TextureFormat::Rgba8UnormSrgb,
        }
    }

    /// Pick the best accumulation format the adapter can render and blend into (runtime capability check).
    pub fn for_adapter(adapter: &wgpu::Adapter) -> Self {
        let f = adapter.get_texture_format_features(wgpu::TextureFormat::Rgba16Float);
        let ok = f.allowed_usages.contains(
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        ) && f.flags.contains(wgpu::TextureFormatFeatureFlags::BLENDABLE);
        if ok {
            AccumFormat::Float16
        } else {
            AccumFormat::Srgb8
        }
    }
}

/// Pixel data of one layer, borrowed from the caller (no copy until it is uploaded).
#[derive(Clone, Copy, Debug)]
pub enum Pixels<'a> {
    /// `width * height * 4` bytes, sRGB-encoded, straight alpha.
    Rgba8Srgb(&'a [u8]),
    /// Planar 4:2:0 video frame: `y` is `width * height`, `u` and `v` are `ceil(w/2) * ceil(h/2)`, tightly packed.
    Yuv420 {
        y: &'a [u8],
        u: &'a [u8],
        v: &'a [u8],
        range: YuvRange,
        matrix: YuvMatrix,
    },
    /// The slot already holds this layer's RGBA pixels: they were written with [`Compositor::set_layer_rgba`] or copied in from the platform
    /// (`copy_external_image_to_texture` on [`Compositor::layer_texture`], e.g. a WebCodecs `VideoFrame`). Nothing is uploaded at render time.
    Resident,
    /// An adjustment layer (M4 T2-03): its picture is everything drawn so far at its `depth` (below it in the stack), copied when the layer is
    /// reached; its effects run on that and the result is placed over it, always over the whole output (`center`/`scale`/`crop` are ignored).
    /// Without effects it changes nothing and is skipped.
    Accumulation,
    /// A nested clip (M4 T2-03): its picture is the layers just before it with a greater `depth` (up to the previous layer at its own depth or
    /// above), composited on their own over transparent at the output size, then placed like any layer (`width` x `height` = the picture's size
    /// in the same units as the other layers' geometry; no display rotation).
    Group,
}

/// One layer: pixels plus a 2D transform and opacity.
#[derive(Clone, Copy, Debug)]
pub struct Layer<'a> {
    pub width: u32,
    pub height: u32,
    pub pixels: Pixels<'a>,
    /// Centre of the layer in output pixels.
    pub center: [f32; 2],
    /// Scale applied to the layer's pixel size.
    pub scale: [f32; 2],
    /// Rotation in radians, clockwise on screen.
    pub rotation: f32,
    /// 0..=1.
    pub opacity: f32,
    /// Display rotation of the media in degrees clockwise (0, 90, 180, 270; other values round to the nearest right angle). At 90/270 the layer's
    /// displayed width and height swap, so `scale` applies to the upright picture and the layer is upright without a `rotation` of its own.
    pub display_rotation: u16,
    /// Crop of the upright picture as fractions removed from the left, top, right, bottom edge (`0 <= v < 1`, opposite edges sum below 1; M2-024).
    /// `center`, `scale` and `rotation` still describe the whole uncropped picture, so cropping never moves the visible part.
    pub crop: [f32; 4],
    /// Mirror the (cropped) picture horizontally / vertically about its own centre. The crop is given on screen, after the mirror.
    pub flip: [bool; 2],
    /// Effects on this layer's picture, in order (EF-20): they run on the upright, cropped picture at its on-screen size, before it is placed.
    pub effects: &'a [FxUse],
    /// A transition into this layer from the layer directly below it (the outgoing picture). Both are drawn by the transition, not on their own.
    /// Ignored on the bottom layer.
    pub transition: Option<FxUse>,
    /// How the layer combines with what is drawn below it: a blend code (`app_model::BlendMode::code`: 0 normal, 1 multiply, 2 screen,
    /// 3 overlay, 4 darken, 5 lighten, 6 add, 7 soft light, 8 difference; others draw as normal). Ignored on a layer that a transition draws.
    pub blend: u32,
    /// How many nested clips (`Pixels::Group`) this layer is inside: 0 = the output itself. A group's own layers follow its depth + 1.
    pub depth: u8,
}

/// The layer before `i` at the same depth with nothing shallower in between (a transition's outgoing partner), if any.
pub fn prev_sibling(layers: &[Layer], i: usize) -> Option<usize> {
    let d = layers[i].depth;
    (0..i)
        .rev()
        .find(|&j| layers[j].depth <= d)
        .filter(|&j| layers[j].depth == d)
}

/// Per layer, for one frame: where its effect uniforms start, its transition target, whether a transition draws it as the outgoing
/// picture, its nested-clip target, and which intermediate holds its effect result.
#[derive(Clone, Copy, Default)]
struct Plan {
    fx: u32,
    trans: u32,
    outgoing: bool,
    group: u32,
    last: u8,
}

/// What [`Compositor::encode_level`] reads besides the compositor: the frame's layers and their transition partners.
struct Level<'a, 'b> {
    layers: &'a [Layer<'b>],
    n: usize,
    #[allow(dead_code)]
    image_blur: bool,
    trans_from: &'a dyn Fn(usize) -> Option<Option<usize>>,
}

/// A nested clip's target (output-sized, accumulation format) and the layer bind group that reads it (premultiplied).
struct GroupTarget {
    w: u32,
    h: u32,
    tex: wgpu::Texture,
    view: wgpu::TextureView,
    group: wgpu::BindGroup,
    gen: u64,
}

fn pass_to(
    enc: &mut wgpu::CommandEncoder,
    label: &str,
    view: &wgpu::TextureView,
    f: &mut dyn FnMut(&mut wgpu::RenderPass),
) {
    let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                store: wgpu::StoreOp::Store,
            },
            depth_slice: None,
        })],
        ..Default::default()
    });
    f(&mut pass);
}

/// A layers pass into `view` as a 'static handle, so the encoder can be used again once it is dropped.
fn begin_pass(
    enc: &mut wgpu::CommandEncoder,
    view: &wgpu::TextureView,
    load: wgpu::LoadOp<wgpu::Color>,
) -> wgpu::RenderPass<'static> {
    enc.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some("layers"),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view,
            resolve_target: None,
            ops: wgpu::Operations {
                load,
                store: wgpu::StoreOp::Store,
            },
            depth_slice: None,
        })],
        ..Default::default()
    })
    .forget_lifetime()
}

/// Where the visible part of a layer lands: its centre and half size in output pixels (before `rotation` about the centre), from the whole
/// picture's `center`, displayed size `dw` x `dh`, `scale` and `crop`. Pure, so it is unit tested without a GPU.
pub fn visible_rect(
    center: [f32; 2],
    dw: f32,
    dh: f32,
    scale: [f32; 2],
    rotation: f32,
    crop: [f32; 4],
) -> ([f32; 2], [f32; 2]) {
    let [l, t, r, b] = crop.map(|v| v.clamp(0.0, 0.999));
    let (w, h) = (dw * scale[0], dh * scale[1]);
    let (ox, oy) = ((l - r) * 0.5 * w, (t - b) * 0.5 * h);
    let (s, c) = rotation.sin_cos();
    (
        [center[0] + ox * c - oy * s, center[1] + ox * s + oy * c],
        [
            w * (1.0 - l - r).max(0.001) * 0.5,
            h * (1.0 - t - b).max(0.001) * 0.5,
        ],
    )
}

/// What to copy from a platform image (`copy_external_image_to_texture`) into a layer texture of `layer` (w, h): the part both have.
/// The copy is validated against the SOURCE's own size, so a copy sized by the layer overruns a source that is smaller (a different clip's
/// frame, a thumbnail) or already closed (size 0) and the whole call is rejected. `None` when there is nothing to copy (closed or empty source):
/// the slot keeps its last picture instead of the GPU reporting a validation error.
pub fn external_copy_extent(layer: (u32, u32), source: (u32, u32)) -> Option<(u32, u32)> {
    let (w, h) = (layer.0.min(source.0), layer.1.min(source.1));
    (w > 0 && h > 0).then_some((w, h))
}

/// Rotation as the row-major matrix `[a, b, c, d]` taking a point of the displayed unit square (centred, y down) to the coded image (centred).
/// Exact for right angles. A phone clip whose probe says 90 is stored sideways; showing it rotated clockwise by 90 makes it upright.
pub fn texture_matrix(display_rotation: u16) -> [f32; 4] {
    match (((display_rotation as u32 + 45) / 90) % 4) as u8 {
        1 => [0.0, 1.0, -1.0, 0.0],
        2 => [-1.0, 0.0, 0.0, -1.0],
        3 => [0.0, -1.0, 1.0, 0.0],
        _ => [1.0, 0.0, 0.0, 1.0],
    }
}

fn swaps_axes(display_rotation: u16) -> bool {
    matches!(((display_rotation as u32 + 45) / 90) % 4, 1 | 3)
}

/// True when `l` (first, bottom layer) already paints every pixel of a `width` x `height` output at full opacity and without a turn, so a
/// blurred background behind it could not be seen and its passes are skipped. Pure, so it is unit tested without a GPU.
pub fn layer_covers_output(l: &Layer, width: u32, height: u32) -> bool {
    let (dw, dh) = if swaps_axes(l.display_rotation) {
        (l.height, l.width)
    } else {
        (l.width, l.height)
    };
    let (c, half) = visible_rect(l.center, dw as f32, dh as f32, l.scale, l.rotation, l.crop);
    let (s, co) = l.rotation.sin_cos();
    l.opacity >= 0.999
        && s.abs() < 1e-4
        && co > 0.0
        && c[0] - half[0] <= 0.5
        && c[1] - half[1] <= 0.5
        && c[0] + half[0] >= width as f32 - 0.5
        && c[1] + half[1] >= height as f32 - 0.5
}

/// Long side of the blur targets in texels, and the blur's tap spacing in those texels for `Background::blur` 0..=100. The targets are sized from
/// the output's *shape*, not its size (never above the output itself), so the blur is the same fraction of the picture at the preview's size and
/// at the export's: preview and export show the same background.
const BLUR_LONG: u32 = 48;
/// The blur targets' size for an output of `w` x `h`: the long side `BLUR_LONG` (or the output's own, when smaller), the short side by aspect.
pub fn backdrop_size(w: u32, h: u32) -> (u32, u32) {
    let (w, h) = (w.max(1), h.max(1));
    let k = (BLUR_LONG as f64 / f64::from(w.max(h))).min(1.0);
    (
        ((f64::from(w) * k).round() as u32).clamp(1, w),
        ((f64::from(h) * k).round() as u32).clamp(1, h),
    )
}
fn blur_step(strength: u8) -> f32 {
    0.3 + f32::from(strength.min(100)) / 100.0 * 1.9
}

/// Pixels the layer quad grows on every side so its edge can fade by exact coverage (`coverage` in the shader).
const AA_MARGIN: f32 = 1.0;

/// The edge margin for a quad: none when it is not turned and every edge already lies on a whole pixel (coverage is 1 everywhere then, and a
/// bigger quad would only change how the rasterizer interpolates the picture's coordinates), else [`AA_MARGIN`].
fn aa_margin(rect: [f32; 4], rot: [f32; 4]) -> f32 {
    let whole = |v: f32| (v - v.round()).abs() < 1e-3;
    let straight = rot[1].abs() < 1e-6 && rot[0] > 0.0;
    if straight
        && whole(rect[0] - rect[2].abs())
        && whole(rect[0] + rect[2].abs())
        && whole(rect[1] - rect[3].abs())
        && whole(rect[1] + rect[3].abs())
    {
        0.0
    } else {
        AA_MARGIN
    }
}

/// The shader's uniform block for `l` drawn into an output of `width` x `height`.
fn layer_uniform(l: &Layer, width: u32, height: u32) -> LayerUniform {
    let (s, c) = l.rotation.sin_cos();
    let (mode, a, b) = match l.pixels {
        Pixels::Rgba8Srgb(_) | Pixels::Resident | Pixels::Accumulation | Pixels::Group => {
            (0.0, [0.0; 4], [0.0; 4])
        }
        Pixels::Yuv420 { range, matrix, .. } => {
            let (a, b) = yuv_params(range, matrix);
            (1.0, a, b)
        }
    };
    let (dw, dh) = if swaps_axes(l.display_rotation) {
        (l.height, l.width)
    } else {
        (l.width, l.height)
    };
    let crop = l.crop.map(|v| v.clamp(0.0, 0.999));
    let (centre, half) = visible_rect(l.center, dw as f32, dh as f32, l.scale, l.rotation, crop);
    let rect = [centre[0], centre[1], half[0], half[1]];
    LayerUniform {
        rect,
        rot: [c, s, l.opacity.clamp(0.0, 1.0), mode],
        out_size: [width as f32, height as f32, l.blend as f32, 0.0],
        yuv_a: a,
        yuv_b: b,
        uv: texture_matrix(l.display_rotation),
        crop,
        flip: [
            l.flip[0] as u8 as f32,
            l.flip[1] as u8 as f32,
            aa_margin(rect, [c, s, 0.0, 0.0]),
            0.0,
        ],
    }
}

/// The uniform for the blurred background's source: the bottom layer `l`, upright, scaled to *cover* a `bw` x `bh` target, ignoring its own
/// transform (so the backdrop stays put while the layer is animated).
fn backdrop_uniform(l: &Layer, bw: u32, bh: u32) -> LayerUniform {
    let mut u = layer_uniform(l, bw, bh);
    let (dw, dh) = if swaps_axes(l.display_rotation) {
        (l.height as f32, l.width as f32)
    } else {
        (l.width as f32, l.height as f32)
    };
    let k = (bw as f32 / dw).max(bh as f32 / dh);
    u.rect = [bw as f32 / 2.0, bh as f32 / 2.0, dw * k / 2.0, dh * k / 2.0];
    u.rot = [1.0, 0.0, 1.0, u.rot[3]];
    u.crop = [0.0; 4];
    u.flip = [0.0; 4];
    u
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct BgParams {
    dir: [f32; 2],
    size: [f32; 2],
}

/// The blurred background's two small targets and the bind groups that read them (rebuilt only when the output size changes).
struct Backdrop {
    w: u32,
    h: u32,
    bw: u32,
    bh: u32,
    _a: wgpu::Texture,
    a_view: wgpu::TextureView,
    _b: wgpu::Texture,
    b_view: wgpu::TextureView,
    /// Reads A, blurs along x (writes B).
    group_h: wgpu::BindGroup,
    /// Reads B, blurs along y (writes A).
    group_v: wgpu::BindGroup,
    /// Reads A, stretched over the whole output.
    group_up: wgpu::BindGroup,
    ubufs: [wgpu::Buffer; 3],
}

/// Counts of GPU objects created by a [`Compositor`]. A steady-state frame must not change any of them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct AllocStats {
    pub textures: u64,
    pub buffers: u64,
    pub bind_groups: u64,
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct LayerUniform {
    rect: [f32; 4],
    rot: [f32; 4],
    out_size: [f32; 4],
    yuv_a: [f32; 4],
    yuv_b: [f32; 4],
    /// Row-major 2x2 `texture_matrix` (display unit square -> coded image).
    uv: [f32; 4],
    /// Crop in display space (left, top, right, bottom fractions); the quad covers only the visible part.
    crop: [f32; 4],
    /// Mirror flags in x and y (1 = mirrored).
    flip: [f32; 4],
}
const UNIFORM_SIZE: u64 = std::mem::size_of::<LayerUniform>() as u64;

struct Target {
    w: u32,
    h: u32,
    _acc: wgpu::Texture,
    acc_view: wgpu::TextureView,
    out: wgpu::Texture,
    out_view: wgpu::TextureView,
    present_group: wgpu::BindGroup,
    /// Blend modes: a copy of the accumulation, the layer alone, and the group that reads both (+ the layer's uniform, dynamic offset).
    blend: Option<BlendTargets>,
}

struct BlendTargets {
    copy: wgpu::Texture,
    /// Reads `copy` as a premultiplied layer: an adjustment layer's picture (M4 T2-03).
    adj_group: wgpu::BindGroup,
    layer: wgpu::Texture,
    layer_view: wgpu::TextureView,
    group: wgpu::BindGroup,
    ubuf_gen: u64,
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Kind {
    Rgba,
    Yuv,
}

/// Persistent GPU state for layer `i`: textures, views and a bind group, rebuilt only when size/kind changes.
struct Slot {
    kind: Kind,
    w: u32,
    h: u32,
    textures: Vec<wgpu::Texture>,
    views: Vec<wgpu::TextureView>,
    group: Option<wgpu::BindGroup>,
    group_gen: u64,
    /// What the RGBA texture holds when the caller named it ([`Compositor::set_layer_rgba_tagged`]); 0 = unnamed (anything else wrote it).
    tag: u64,
}

/// Layers in (bottom first), frame out.
pub struct Compositor {
    device: wgpu::Device,
    queue: wgpu::Queue,
    accum: AccumFormat,
    layer_bgl: wgpu::BindGroupLayout,
    layer_pipe: wgpu::RenderPipeline,
    /// RGBA layers only: one texture sample per pixel instead of three (M3 W1-05; same maths as `fs_layer` in RGBA mode).
    rgba_pipe: wgpu::RenderPipeline,
    prefilter_pipe: wgpu::RenderPipeline,
    /// Blend modes other than normal (T1-07): reads a copy of the accumulation and the layer drawn alone.
    blend_bgl: wgpu::BindGroupLayout,
    blend_pipe: wgpu::RenderPipeline,
    present_bgl: wgpu::BindGroupLayout,
    present_pipe: wgpu::RenderPipeline,
    /// Present with straight alpha (transparent export, `set_transparent`).
    present_straight_pipe: wgpu::RenderPipeline,
    transparent: bool,
    /// Preview of a transparent export: layers over a grey checkerboard, project background ignored (`set_transparent_preview`).
    present_checker_pipe: wgpu::RenderPipeline,
    checker: bool,
    sampler: wgpu::Sampler,
    _dummy_tex: wgpu::Texture,
    dummy_view: wgpu::TextureView,
    target: Option<Target>,
    slots: Vec<Slot>,
    ubuf: wgpu::Buffer,
    ubuf_cap: usize,
    ubuf_gen: u64,
    stride: usize,
    scratch: Vec<u8>,
    readback: Option<(wgpu::Buffer, u64)>,
    stats: AllocStats,
    uploads: u64,
    background: Background,
    bg_bgl: wgpu::BindGroupLayout,
    blur_pipe: wgpu::RenderPipeline,
    copy_pipe: wgpu::RenderPipeline,
    backdrop: Option<Backdrop>,
    /// Draws a premultiplied intermediate (an effect chain's result) as a layer.
    premul_pipe: wgpu::RenderPipeline,
    fx_bgl: wgpu::BindGroupLayout,
    fx_layout: wgpu::PipelineLayout,
    fx_pipes: Vec<fx::FxPipe>,
    fx_ubuf: wgpu::Buffer,
    fx_ubuf_cap: usize,
    fx_ubuf_gen: u64,
    fx_scratch: Vec<u8>,
    fx_slots: Vec<Option<fx::FxSlot>>,
    trans: Vec<Option<fx::TransTarget>>,
    /// LUTs by handle (format 2), the generation counter for replaced textures, and the 1 x 1 texture bound where there is none.
    luts: Vec<Option<fx::LutTex>>,
    lut_gen: u64,
    dummy_lut: (wgpu::Texture, wgpu::TextureView),
    /// Nested clips' targets (M4 T2-03), one per group layer of a frame, kept between frames.
    groups: Vec<GroupTarget>,
    /// Per-layer bookkeeping of the frame being drawn (kept so a steady-state frame allocates nothing).
    plan: Vec<Plan>,
}

impl Compositor {
    /// `accum` normally comes from [`AccumFormat::for_adapter`].
    pub fn new(device: wgpu::Device, queue: wgpu::Queue, accum: AccumFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader.wgsl").into()),
        });
        let tex_entry = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let layer_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("layer"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: true,
                        min_binding_size: NonZeroU64::new(UNIFORM_SIZE),
                    },
                    count: None,
                },
                tex_entry(1),
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                tex_entry(3),
                tex_entry(4),
            ],
        });
        let unfilterable_tex = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let present_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("present"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            }],
        });
        let premul = PREMULTIPLIED;
        let mk = |label, bgl: &wgpu::BindGroupLayout, vs, fs, format, blend| {
            let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some(label),
                bind_group_layouts: &[bgl],
                push_constant_ranges: &[],
            });
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some(vs),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(fs),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                multiview: None,
                cache: None,
            })
        };
        let layer_pipe = mk(
            "layer",
            &layer_bgl,
            "vs_layer",
            "fs_layer",
            accum.texture_format(),
            Some(premul),
        );
        let rgba_pipe = mk(
            "layer rgba",
            &layer_bgl,
            "vs_layer",
            "fs_layer_rgba",
            accum.texture_format(),
            Some(premul),
        );
        let premul_pipe = mk(
            "layer premultiplied",
            &layer_bgl,
            "vs_layer",
            "fs_layer_premul",
            accum.texture_format(),
            Some(premul),
        );
        let prefilter_pipe = mk(
            "backdrop source",
            &layer_bgl,
            "vs_layer",
            "fs_layer_prefilter",
            accum.texture_format(),
            None,
        );
        let blend_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("blend"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: true,
                        min_binding_size: NonZeroU64::new(UNIFORM_SIZE),
                    },
                    count: None,
                },
                unfilterable_tex(1),
                unfilterable_tex(2),
            ],
        });
        let blend_pipe = mk(
            "blend",
            &blend_bgl,
            "vs_full",
            "fs_blend",
            accum.texture_format(),
            None,
        );
        let present_pipe = mk(
            "present",
            &present_bgl,
            "vs_full",
            "fs_present",
            OUTPUT_FORMAT,
            None,
        );
        let present_straight_pipe = mk(
            "present straight",
            &present_bgl,
            "vs_full",
            "fs_present_straight",
            OUTPUT_FORMAT,
            None,
        );
        let present_checker_pipe = mk(
            "present checker",
            &present_bgl,
            "vs_full",
            "fs_present_checker",
            OUTPUT_FORMAT,
            None,
        );
        let bg_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("backdrop"),
            entries: &[
                tex_entry(0),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: NonZeroU64::new(std::mem::size_of::<BgParams>() as u64),
                    },
                    count: None,
                },
            ],
        });
        let blur_pipe = mk(
            "backdrop blur",
            &bg_bgl,
            "vs_full",
            "fs_blur",
            accum.texture_format(),
            None,
        );
        let copy_pipe = mk(
            "backdrop copy",
            &bg_bgl,
            "vs_full",
            "fs_copy",
            accum.texture_format(),
            None,
        );
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let dummy_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("dummy plane"),
            size: wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let dummy_view = dummy_tex.create_view(&Default::default());
        let stride = (device.limits().min_uniform_buffer_offset_alignment as usize)
            .max(UNIFORM_SIZE as usize)
            .next_multiple_of(device.limits().min_uniform_buffer_offset_alignment as usize);
        let ubuf_cap = 8;
        let ubuf = Self::make_ubuf(&device, ubuf_cap * stride);
        let fx_bgl = fx::fx_bind_group_layout(&device);
        let fx_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("effect"),
            bind_group_layouts: &[&fx_bgl],
            push_constant_ranges: &[],
        });
        let fx_ubuf_cap = 4;
        let fx_ubuf = fx::make_fx_ubuf(&device, fx_ubuf_cap);
        let dummy_lut = fx::dummy_lut(&device);
        Self {
            device,
            queue,
            accum,
            layer_bgl,
            layer_pipe,
            rgba_pipe,
            prefilter_pipe,
            blend_bgl,
            blend_pipe,
            present_bgl,
            present_pipe,
            present_straight_pipe,
            transparent: false,
            present_checker_pipe,
            checker: false,
            sampler,
            _dummy_tex: dummy_tex,
            dummy_view,
            target: None,
            slots: Vec::new(),
            ubuf,
            ubuf_cap,
            ubuf_gen: 0,
            stride,
            scratch: Vec::new(),
            readback: None,
            stats: AllocStats {
                textures: 2,
                buffers: 2,
                bind_groups: 0,
            },
            premul_pipe,
            fx_bgl,
            fx_layout,
            fx_pipes: Vec::new(),
            fx_ubuf,
            fx_ubuf_cap,
            fx_ubuf_gen: 0,
            fx_scratch: Vec::new(),
            fx_slots: Vec::new(),
            trans: Vec::new(),
            luts: Vec::new(),
            lut_gen: 0,
            dummy_lut,
            groups: Vec::new(),
            plan: Vec::new(),
            uploads: 0,
            background: Background::default(),
            bg_bgl,
            blur_pipe,
            copy_pipe,
            backdrop: None,
        }
    }

    /// What is drawn behind the layers from now on (until set again): black, a flat colour, or the bottom layer blurred (TL-19,
    /// `docs/features/background.md`). Preview and export call it before every frame, so both draw the same pixels.
    pub fn set_background(&mut self, background: Background) {
        // Transparent output ignores the project background (it would have to be drawn behind the layers).
        self.background = if self.transparent || self.checker {
            Background::default()
        } else {
            background
        };
    }

    /// Transparent output (M4 T2-06, EX-06): the project background is ignored (nothing is drawn behind the layers) and the frame comes out with
    /// STRAIGHT alpha (colour not multiplied by alpha), sRGB, so an encoder with an alpha channel keeps what the layers leave uncovered. Sticks
    /// until set again. Call it before `render`.
    pub fn set_transparent(&mut self, on: bool) {
        self.transparent = on;
        if on {
            self.background = Background::default();
        }
    }

    /// Preview of a transparent export (M4 T2-06): the project background is ignored and what the layers leave uncovered shows as a grey
    /// checkerboard (opaque output, for the preview canvas). Sticks until set again.
    pub fn set_transparent_preview(&mut self, on: bool) {
        self.checker = on;
        if on {
            self.background = Background::default();
        }
    }

    /// True when the background is a blurred image (T3-02): the host passes the image as the bottom layer, and the compositor blurs it into the
    /// backdrop instead of drawing it. The host sets this mode only when it really did pass the picture (missing media: black instead).
    fn backdrop_is_bottom_layer(&self) -> bool {
        self.background.mode == BackgroundMode::Image && self.background.image_fit == ImageFit::Blur
    }

    /// (Re)build the blur targets for an output of `w` x `h`: two small textures (A, B) and the bind groups that read them.
    fn ensure_backdrop(&mut self, w: u32, h: u32) {
        if self.backdrop.as_ref().is_some_and(|b| b.w == w && b.h == h) {
            return;
        }
        let (bw, bh) = backdrop_size(w, h);
        let mk_tex = |label| {
            self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d {
                    width: bw,
                    height: bh,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: self.accum.texture_format(),
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
        };
        let (a, b) = (mk_tex("backdrop a"), mk_tex("backdrop b"));
        let (a_view, b_view) = (
            a.create_view(&Default::default()),
            b.create_view(&Default::default()),
        );
        let mk_buf = || {
            self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("backdrop params"),
                size: std::mem::size_of::<BgParams>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let ubufs = [mk_buf(), mk_buf(), mk_buf()];
        let group = |view: &wgpu::TextureView, ubuf: &wgpu::Buffer| {
            self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("backdrop"),
                layout: &self.bg_bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: ubuf.as_entire_binding(),
                    },
                ],
            })
        };
        let (group_h, group_v, group_up) = (
            group(&a_view, &ubufs[0]),
            group(&b_view, &ubufs[1]),
            group(&a_view, &ubufs[2]),
        );
        self.stats.textures += 2;
        self.stats.buffers += 3;
        self.stats.bind_groups += 3;
        self.backdrop = Some(Backdrop {
            w,
            h,
            bw,
            bh,
            _a: a,
            a_view,
            _b: b,
            b_view,
            group_h,
            group_v,
            group_up,
            ubufs,
        });
    }

    fn make_ubuf(device: &wgpu::Device, size: usize) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("layer uniforms"),
            size: size as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    pub fn accum_format(&self) -> AccumFormat {
        self.accum
    }

    /// GPU objects created so far. Equal before and after a steady-state frame (same output size, same layer sizes and kinds).
    pub fn alloc_stats(&self) -> AllocStats {
        self.stats
    }

    fn ensure_target(&mut self, w: u32, h: u32) {
        if self.target.as_ref().is_some_and(|t| t.w == w && t.h == h) {
            return;
        }
        let size = wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        };
        let acc = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("accum"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.accum.texture_format(),
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let out = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("output"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let acc_view = acc.create_view(&Default::default());
        let out_view = out.create_view(&Default::default());
        let present_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("present"),
            layout: &self.present_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&acc_view),
            }],
        });
        self.stats.textures += 2;
        self.stats.bind_groups += 1;
        self.target = Some(Target {
            w,
            h,
            _acc: acc,
            acc_view,
            out,
            out_view,
            present_group,
            blend: None,
        });
    }

    /// The blend-mode targets (a copy of the accumulation and the layer alone) and their bind group, made on first use at this output size.
    fn ensure_blend(&mut self) {
        let t = self.target.as_mut().expect("target");
        if t.blend
            .as_ref()
            .is_some_and(|b| b.ubuf_gen == self.ubuf_gen)
        {
            return;
        }
        let size = wgpu::Extent3d {
            width: t.w,
            height: t.h,
            depth_or_array_layers: 1,
        };
        let format = self.accum.texture_format();
        let (copy, layer) = match t.blend.take() {
            Some(b) => (b.copy, b.layer),
            None => {
                let mk = |label, usage| {
                    self.device.create_texture(&wgpu::TextureDescriptor {
                        label: Some(label),
                        size,
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format,
                        usage,
                        view_formats: &[],
                    })
                };
                self.stats.textures += 2;
                (
                    mk(
                        "blend backdrop copy",
                        wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                    ),
                    mk(
                        "blend layer",
                        wgpu::TextureUsages::TEXTURE_BINDING
                            | wgpu::TextureUsages::RENDER_ATTACHMENT,
                    ),
                )
            }
        };
        let layer_view = layer.create_view(&Default::default());
        let copy_view = copy.create_view(&Default::default());
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("blend"),
            layout: &self.blend_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                        buffer: &self.ubuf,
                        offset: 0,
                        size: NonZeroU64::new(UNIFORM_SIZE),
                    }),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&copy_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&layer_view),
                },
            ],
        });
        let adj_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("adjustment source"),
            layout: &self.layer_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                        buffer: &self.ubuf,
                        offset: 0,
                        size: NonZeroU64::new(UNIFORM_SIZE),
                    }),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&copy_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&self.dummy_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&self.dummy_view),
                },
            ],
        });
        self.stats.bind_groups += 2;
        t.blend = Some(BlendTargets {
            adj_group,
            copy,
            layer,
            layer_view,
            group,
            ubuf_gen: self.ubuf_gen,
        });
    }

    /// `count` nested-clip targets at the output size, with bind groups pointing at the current uniform buffer.
    fn ensure_groups(&mut self, count: usize, w: u32, h: u32) {
        for k in 0..count {
            let size_ok = self.groups.get(k).is_some_and(|g| g.w == w && g.h == h);
            if size_ok && self.groups[k].gen == self.ubuf_gen {
                continue;
            }
            if !size_ok {
                let tex = self.device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("nested"),
                    size: wgpu::Extent3d {
                        width: w,
                        height: h,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: self.accum.texture_format(),
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING
                        | wgpu::TextureUsages::COPY_SRC,
                    view_formats: &[],
                });
                self.stats.textures += 1;
                let view = tex.create_view(&Default::default());
                let group = self.layer_group(&view);
                self.stats.bind_groups += 1;
                let g = GroupTarget {
                    w,
                    h,
                    tex,
                    view,
                    group,
                    gen: self.ubuf_gen,
                };
                if k < self.groups.len() {
                    self.groups[k] = g;
                } else {
                    self.groups.push(g);
                }
            } else {
                let group = self.layer_group(&self.groups[k].view);
                self.stats.bind_groups += 1;
                self.groups[k].group = group;
                self.groups[k].gen = self.ubuf_gen;
            }
        }
    }

    fn ensure_uniforms(&mut self, layers: usize) {
        if layers <= self.ubuf_cap {
            return;
        }
        self.ubuf_cap = layers.next_power_of_two();
        self.ubuf = Self::make_ubuf(&self.device, self.ubuf_cap * self.stride);
        self.ubuf_gen += 1; // every cached bind group points at the old buffer
        self.stats.buffers += 1;
    }

    /// Make slot `i` match layer `l` (re-creating textures only when kind or size changed), upload its pixels, and (re)build its bind group if stale.
    fn prepare_slot(&mut self, i: usize, l: &Layer) {
        let kind = match l.pixels {
            Pixels::Rgba8Srgb(_) | Pixels::Resident | Pixels::Accumulation | Pixels::Group => {
                Kind::Rgba
            }
            Pixels::Yuv420 { .. } => Kind::Yuv,
        };
        while self.slots.len() <= i {
            self.slots.push(Slot {
                kind,
                w: 0,
                h: 0,
                textures: vec![],
                views: vec![],
                group: None,
                group_gen: 0,
                tag: 0,
            });
        }
        let slot = &mut self.slots[i];
        if slot.textures.is_empty() || slot.kind != kind || slot.w != l.width || slot.h != l.height
        {
            let dims: Vec<(u32, u32, wgpu::TextureFormat)> = match kind {
                Kind::Rgba => vec![(l.width, l.height, wgpu::TextureFormat::Rgba8UnormSrgb)],
                Kind::Yuv => {
                    let (cw, ch) = (l.width.div_ceil(2), l.height.div_ceil(2));
                    vec![
                        (l.width, l.height, wgpu::TextureFormat::R8Unorm),
                        (cw, ch, wgpu::TextureFormat::R8Unorm),
                        (cw, ch, wgpu::TextureFormat::R8Unorm),
                    ]
                }
            };
            slot.textures.clear();
            slot.views.clear();
            for (w, h, format) in dims {
                let t = self.device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("layer plane"),
                    size: wgpu::Extent3d {
                        width: w,
                        height: h,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    // RENDER_ATTACHMENT: `copy_external_image_to_texture` (VideoFrame import) needs it on the destination.
                    usage: wgpu::TextureUsages::TEXTURE_BINDING
                        | wgpu::TextureUsages::COPY_DST
                        | wgpu::TextureUsages::RENDER_ATTACHMENT,
                    view_formats: &[],
                });
                slot.views.push(t.create_view(&Default::default()));
                slot.textures.push(t);
                self.stats.textures += 1;
            }
            slot.kind = kind;
            slot.w = l.width;
            slot.h = l.height;
            slot.group = None;
            slot.tag = 0;
        }
        let up = |tex: &wgpu::Texture, data: &[u8], w: u32, h: u32, bpp: u32| {
            assert_eq!(
                data.len(),
                (w * h * bpp) as usize,
                "layer plane has the wrong byte length for {w}x{h}"
            );
            self.queue.write_texture(
                tex.as_image_copy(),
                data,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(w * bpp),
                    rows_per_image: Some(h),
                },
                wgpu::Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
            );
        };
        match l.pixels {
            Pixels::Rgba8Srgb(d) => {
                up(&slot.textures[0], d, l.width, l.height, 4);
                slot.tag = 0;
                self.uploads += 1;
            }
            Pixels::Resident | Pixels::Accumulation | Pixels::Group => {}
            Pixels::Yuv420 { y, u, v, .. } => {
                let (cw, ch) = (l.width.div_ceil(2), l.height.div_ceil(2));
                up(&slot.textures[0], y, l.width, l.height, 1);
                up(&slot.textures[1], u, cw, ch, 1);
                up(&slot.textures[2], v, cw, ch, 1);
                slot.tag = 0;
                self.uploads += 1;
            }
        }
        if slot.group.is_none() || slot.group_gen != self.ubuf_gen {
            let (v1, v2) = match kind {
                Kind::Rgba => (&self.dummy_view, &self.dummy_view),
                Kind::Yuv => (&slot.views[1], &slot.views[2]),
            };
            slot.group = Some(self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("layer"),
                layout: &self.layer_bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                            buffer: &self.ubuf,
                            offset: 0,
                            size: NonZeroU64::new(UNIFORM_SIZE),
                        }),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&slot.views[0]),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::TextureView(v1),
                    },
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: wgpu::BindingResource::TextureView(v2),
                    },
                ],
            }));
            slot.group_gen = self.ubuf_gen;
            self.stats.bind_groups += 1;
        }
    }

    /// Composite `layers` (bottom first) over opaque black into the persistent `OUTPUT_FORMAT` texture of `width` x `height`.
    /// The returned texture is overwritten by the next call.
    pub fn render(&mut self, width: u32, height: u32, layers: &[Layer]) -> &wgpu::Texture {
        self.render_inner(width, height, layers, None);
        &self.target.as_ref().expect("target").out
    }

    /// Like [`Compositor::render`], but the final sRGB-encoded pass writes straight into `view` (a canvas surface texture) instead of the internal
    /// output texture. `view` must be `width` x `height` and [`OUTPUT_FORMAT`]. It is the same shader pass over the same accumulation, so the
    /// pixels equal what `render` + readback produce (the preview/export parity guarantee, tested).
    pub fn render_to_view(
        &mut self,
        width: u32,
        height: u32,
        layers: &[Layer],
        view: &wgpu::TextureView,
    ) {
        self.render_inner(width, height, layers, Some(view));
    }

    /// Make slot `i` an RGBA slot of `width` x `height` and return its texture, for the platform to copy pixels into
    /// (`Queue::copy_external_image_to_texture`). Pair with [`Pixels::Resident`]. Allocates only when the slot is new or its size changed.
    pub fn layer_texture(&mut self, i: usize, width: u32, height: u32) -> &wgpu::Texture {
        self.ensure_rgba_slot(i, width, height);
        self.slots[i].tag = 0; // the platform writes something we cannot name
        &self.slots[i].textures[0]
    }

    /// Slot `i` is an RGBA slot of `width` x `height` that still holds the pixels last written with
    /// [`Compositor::set_layer_rgba_tagged`] under `tag` (non-zero): draw it as [`Pixels::Resident`] without uploading again (M3 W1-05: a
    /// title's bitmap is uploaded once per change, not every frame).
    pub fn layer_holds(&self, i: usize, width: u32, height: u32, tag: u64) -> bool {
        tag != 0
            && self.slots.get(i).is_some_and(|s| {
                s.kind == Kind::Rgba
                    && !s.textures.is_empty()
                    && s.w == width
                    && s.h == height
                    && s.tag == tag
            })
    }

    /// [`Compositor::set_layer_rgba`], remembering that slot `i` now holds the picture named `tag` (the caller's id for these exact pixels;
    /// 0 = no name) until anything else is written there.
    pub fn set_layer_rgba_tagged(
        &mut self,
        i: usize,
        width: u32,
        height: u32,
        data: &[u8],
        tag: u64,
    ) {
        self.set_layer_rgba(i, width, height, data);
        self.slots[i].tag = tag;
    }

    /// Layer pictures uploaded from CPU memory so far (RGBA or YUV, one per layer). Unlike [`AllocStats`] it grows with every frame of video;
    /// a still title adds one per change.
    pub fn upload_count(&self) -> u64 {
        self.uploads
    }

    /// Upload RGBA pixels (sRGB, straight alpha, `width * height * 4` bytes) into slot `i` now. Pair with [`Pixels::Resident`].
    pub fn set_layer_rgba(&mut self, i: usize, width: u32, height: u32, data: &[u8]) {
        assert_eq!(
            data.len(),
            (width * height * 4) as usize,
            "wrong RGBA length"
        );
        self.ensure_rgba_slot(i, width, height);
        self.slots[i].tag = 0;
        self.uploads += 1;
        self.queue.write_texture(
            self.slots[i].textures[0].as_image_copy(),
            data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: Some(height),
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
    }

    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    fn ensure_rgba_slot(&mut self, i: usize, width: u32, height: u32) {
        let l = Layer {
            width,
            height,
            pixels: Pixels::Resident,
            center: [0.0; 2],
            scale: [1.0; 2],
            rotation: 0.0,
            opacity: 1.0,
            display_rotation: 0,
            crop: [0.0; 4],
            flip: [false; 2],
            effects: &[],
            transition: None,
            blend: 0,
            depth: 0,
        };
        self.prepare_slot(i, &l);
    }

    /// A layer bind group (uniform at a dynamic offset, `view` as the picture, no chroma planes) for drawing an intermediate as a layer.
    pub(crate) fn layer_group(&self, view: &wgpu::TextureView) -> wgpu::BindGroup {
        self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("placed effect result"),
            layout: &self.layer_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                        buffer: &self.ubuf,
                        offset: 0,
                        size: NonZeroU64::new(UNIFORM_SIZE),
                    }),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&self.dummy_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&self.dummy_view),
                },
            ],
        })
    }

    fn render_inner(
        &mut self,
        width: u32,
        height: u32,
        layers: &[Layer],
        view: Option<&wgpu::TextureView>,
    ) {
        self.ensure_target(width, height);
        let n = layers.len();
        // Layers whose picture is drawn by the compositor itself (an adjustment layer, a nested clip's group, M4 T2-03): their effect chains
        // run when that picture exists, inside the layers pass, not before it.
        let deferred = |l: &Layer| matches!(l.pixels, Pixels::Accumulation | Pixels::Group);
        let plain_bottom = layers.first().is_some_and(|l| l.depth == 0 && !deferred(l));
        // The blurred background needs the bottom layer's pixels and one more uniform slot (after the layers') for its cover-fit placement.
        // A blurred image background (T3-02): the bottom layer IS the backdrop picture, blurred the same way and never drawn sharp.
        let image_blur = self.backdrop_is_bottom_layer() && plain_bottom;
        let blur = image_blur
            || (self.background.mode == BackgroundMode::Blur
                && plain_bottom
                && !layer_covers_output(&layers[0], width, height));
        // Uniform slots: 0..n the layers as placed, n..2n the effect chains' upright draws (EF-20), 2n the backdrop source.
        let bd_slot = 2 * n;
        self.ensure_uniforms(2 * n + usize::from(blur));
        if blur {
            self.ensure_backdrop(width, height);
        }
        let live_adjust =
            |l: &Layer| matches!(l.pixels, Pixels::Accumulation) && !l.effects.is_empty();
        if layers
            .iter()
            .any(|l| (1..=8).contains(&l.blend) || live_adjust(l))
        {
            self.ensure_blend();
        }
        let n_groups = layers
            .iter()
            .filter(|l| matches!(l.pixels, Pixels::Group))
            .count();
        self.ensure_groups(n_groups, width, height);
        let mut plan = std::mem::take(&mut self.plan);
        plan.clear();
        plan.resize(n, Plan::default());
        // The layer a transition into layer `i` comes from: the one before it at the same nesting depth (a nested clip's own layers are
        // composited into its picture first). `Some(None)` when nothing is below it (the first clip, or one after a gap): the transition
        // then runs from an empty picture, so the clip comes in over the background (a fade in from black for a dissolve). None (drawn
        // plainly) for an adjustment layer, for one whose partner is one, or for the image backdrop.
        let trans_from = |i: usize| -> Option<Option<usize>> {
            layers[i].transition?;
            let adj = |l: &Layer| matches!(l.pixels, Pixels::Accumulation);
            if adj(&layers[i]) {
                return None;
            }
            match prev_sibling(layers, i) {
                None => Some(None),
                Some(j) => (!(adj(&layers[j]) || (image_blur && j == 0))).then_some(Some(j)),
            }
        };
        // one uniform slot per effect pass (format 2: an effect may have up to 4) and per transition
        let fx_uses: usize = layers
            .iter()
            .flat_map(|l| l.effects)
            .map(|e| self.fx_pipes[e.fx.0 as usize].pipes.len())
            .sum::<usize>()
            + (0..n).filter(|&i| trans_from(i).is_some()).count();
        self.ensure_fx_uniforms(fx_uses);
        self.scratch.clear();
        self.scratch
            .resize((2 * n + usize::from(blur)) * self.stride, 0);
        let max_side = self
            .device
            .limits()
            .max_texture_dimension_2d
            .min(2 * width.max(height));
        let mut fx_j = 0usize;
        let mut n_trans = 0usize;
        let mut n_group = 0u32;
        for (i, l) in layers.iter().enumerate() {
            debug_assert!(
                l.effects
                    .iter()
                    .all(|e| self.fx_pipes[e.fx.0 as usize].kind == app_fx::Kind::Effect)
                    && l.transition.is_none_or(
                        |t| self.fx_pipes[t.fx.0 as usize].kind == app_fx::Kind::Transition
                    ),
                "an effect used as a transition or the other way round"
            );
            plan[i].fx = fx_j as u32;
            if let Some(Some(j)) = trans_from(i) {
                plan[j].outgoing = true;
            }
            if matches!(l.pixels, Pixels::Group) {
                plan[i].group = n_group;
                n_group += 1;
            }
            if !deferred(l) {
                self.prepare_slot(i, l);
            }
            let mut u = layer_uniform(l, width, height);
            if matches!(l.pixels, Pixels::Accumulation) {
                // an adjustment layer covers the whole output, whatever geometry it was given
                u.rect = [
                    width as f32 / 2.0,
                    height as f32 / 2.0,
                    width as f32 / 2.0,
                    height as f32 / 2.0,
                ];
                u.rot = [1.0, 0.0, u.rot[2], 0.0];
                u.uv = [1.0, 0.0, 0.0, 1.0];
                u.crop = [0.0; 4];
                u.flip = [0.0; 4];
            }
            if !l.effects.is_empty() {
                let (fw, fh) = fx_target_size([u.rect[2], u.rect[3]], max_side);
                let bleed: f32 = l
                    .effects
                    .iter()
                    .map(|e| self.fx_pipes[e.fx.0 as usize].bleed)
                    .sum();
                let m = fx_margin(bleed, fh, max_side.saturating_sub(fw.max(fh)) / 2);
                let (tw, th) = (fw + 2 * m, fh + 2 * m);
                // the upright draw: the visible picture fills the middle of the intermediate, opaque (opacity applies when it is placed)
                let mut up = u;
                up.out_size = [tw as f32, th as f32, up.out_size[2], up.out_size[3]];
                up.rect = [
                    tw as f32 / 2.0,
                    th as f32 / 2.0,
                    fw as f32 / 2.0,
                    fh as f32 / 2.0,
                ];
                up.rot = [1.0, 0.0, 1.0, up.rot[3]];
                up.flip[2] = 0.0; // exact quad: it fills the intermediate
                let at = (n + i) * self.stride;
                self.scratch[at..at + UNIFORM_SIZE as usize]
                    .copy_from_slice(bytemuck::bytes_of(&up));
                // placed: the intermediate is already upright, cropped and mirrored; the margin widens the quad around the same centre
                let (kx, ky) = (
                    2.0 * u.rect[2].abs() / fw as f32,
                    2.0 * u.rect[3].abs() / fh as f32,
                );
                u.rect[2] += m as f32 * kx * u.rect[2].signum();
                u.rect[3] += m as f32 * ky * u.rect[3].signum();
                u.uv = [1.0, 0.0, 0.0, 1.0];
                u.crop = [0.0; 4];
                u.flip = [0.0, 0.0, aa_margin(u.rect, u.rot), 0.0];
                u.rot[3] = 0.0;
                self.ensure_fx_slot(i, tw, th);
                for (k, e) in l.effects.iter().enumerate() {
                    let mut frame = app_fx::shader::FrameBlock::new(fw, fh, m, e.progress, e.time);
                    if let Some(t) = self.bound_lut(e) {
                        frame.lut = t.info;
                    }
                    let mut scales = [1.0f64; app_fx::MAX_PASSES];
                    let fp = &self.fx_pipes[e.fx.0 as usize];
                    let np = fp.scales.len().min(scales.len());
                    scales[..np].copy_from_slice(&fp.scales[..np]);
                    for &s in &scales[..np] {
                        let (pw, ph) = app_fx::shader::pass_size(tw, th, s);
                        self.stage_fx(fx_j, frame.at_scale(s as f32, pw, ph), &e.params);
                        fx_j += 1;
                    }
                    if self.needs_pass_set(e) {
                        self.ensure_pass_set(i, k, e, k % 2);
                    }
                }
            }
            self.scratch[i * self.stride..i * self.stride + UNIFORM_SIZE as usize]
                .copy_from_slice(bytemuck::bytes_of(&u));
            if trans_from(i).is_some() {
                let t = l.transition.expect("transition");
                self.ensure_trans(n_trans, width, height);
                let frame = app_fx::shader::FrameBlock::new(width, height, 0, t.progress, t.time);
                self.stage_fx(fx_j, frame, &t.params);
                plan[i].trans = n_trans as u32;
                fx_j += 1;
                n_trans += 1;
            }
        }
        if blur {
            let bd = self.backdrop.as_ref().expect("backdrop");
            let u = backdrop_uniform(&layers[0], bd.bw, bd.bh);
            let at = bd_slot * self.stride;
            self.scratch[at..at + UNIFORM_SIZE as usize].copy_from_slice(bytemuck::bytes_of(&u));
            let step = blur_step(self.background.blur);
            let (bw, bh) = (bd.bw as f32, bd.bh as f32);
            let w = |i: usize, dir: [f32; 2], size: [f32; 2]| {
                self.queue.write_buffer(
                    &bd.ubufs[i],
                    0,
                    bytemuck::bytes_of(&BgParams { dir, size }),
                );
            };
            w(0, [step / bw, 0.0], [bw, bh]);
            w(1, [0.0, step / bh], [bw, bh]);
            w(2, [0.0, 0.0], [width as f32, height as f32]);
        }
        if !layers.is_empty() {
            self.queue.write_buffer(&self.ubuf, 0, &self.scratch);
        }
        if fx_j > 0 {
            self.queue
                .write_buffer(&self.fx_ubuf, 0, &self.fx_scratch[..fx_j * fx::FX_STRIDE]);
        }

        let t = self.target.as_ref().expect("target");
        let mut enc = self.device.create_command_encoder(&Default::default());
        if blur {
            let bd = self.backdrop.as_ref().expect("backdrop");
            // 1. the bottom layer, cover-fit and downsampled, into A
            pass_to(&mut enc, "backdrop source", &bd.a_view, &mut |pass| {
                pass.set_pipeline(&self.prefilter_pipe);
                pass.set_bind_group(
                    0,
                    self.slots[0].group.as_ref().expect("bind group"),
                    &[(bd_slot * self.stride) as u32],
                );
                pass.draw(0..6, 0..1);
            });
            // 2. blur along x: A -> B, 3. along y: B -> A
            pass_to(&mut enc, "backdrop blur x", &bd.b_view, &mut |pass| {
                pass.set_pipeline(&self.blur_pipe);
                pass.set_bind_group(0, &bd.group_h, &[]);
                pass.draw(0..3, 0..1);
            });
            pass_to(&mut enc, "backdrop blur y", &bd.a_view, &mut |pass| {
                pass.set_pipeline(&self.blur_pipe);
                pass.set_bind_group(0, &bd.group_v, &[]);
                pass.draw(0..3, 0..1);
            });
        }
        // Effect chains of layers with their own pictures (EF-20): upright draw into A, then each effect A -> B -> A ...
        for (i, l) in layers.iter().enumerate() {
            if !l.effects.is_empty() && !deferred(l) {
                let fs = self.fx_slots[i].as_ref().expect("effect slot");
                let slot = &self.slots[i];
                pass_to(&mut enc, "effect source", &fs.views[0], &mut |pass| {
                    pass.set_pipeline(match slot.kind {
                        Kind::Rgba => &self.rgba_pipe,
                        Kind::Yuv => &self.layer_pipe,
                    });
                    pass.set_bind_group(
                        0,
                        slot.group.as_ref().expect("bind group"),
                        &[((n + i) * self.stride) as u32],
                    );
                    pass.draw(0..6, 0..1);
                });
                plan[i].last = self.encode_chain(&mut enc, i, l, plan[i].fx as usize);
            }
        }
        let clear = match self.background.mode {
            _ if self.transparent || self.checker => wgpu::Color::TRANSPARENT,
            BackgroundMode::Colour => {
                let [r, g, b] = self
                    .background
                    .colour
                    .map(|c| f64::from(srgb_to_linear(f32::from(c) / 255.0)));
                wgpu::Color { r, g, b, a: 1.0 }
            }
            _ => wgpu::Color::TRANSPARENT,
        };
        let lv = Level {
            layers,
            n,
            image_blur,
            trans_from: &trans_from,
        };
        // Nested clips (M4 T2-03), innermost first (a group's layers come right before it): each group's own layers into its target, then
        // its effect chain on that picture. A parent level then draws the group like a layer.
        for (g, l) in layers.iter().enumerate() {
            if !matches!(l.pixels, Pixels::Group) {
                continue;
            }
            let gt = &self.groups[plan[g].group as usize];
            let mut first = g;
            while first > 0 && layers[first - 1].depth > l.depth {
                first -= 1;
            }
            let members = (first..g).filter(|&j| layers[j].depth == l.depth + 1);
            self.encode_level(
                &mut enc,
                &lv,
                &mut plan,
                members,
                (&gt.tex, &gt.view),
                wgpu::Color::TRANSPARENT,
                false,
            );
            if !l.effects.is_empty() {
                let fs = self.fx_slots[g].as_ref().expect("effect slot");
                pass_to(&mut enc, "nested source", &fs.views[0], &mut |pass| {
                    pass.set_pipeline(&self.premul_pipe);
                    pass.set_bind_group(0, &gt.group, &[((n + g) * self.stride) as u32]);
                    pass.draw(0..6, 0..1);
                });
                plan[g].last = self.encode_chain(&mut enc, g, l, plan[g].fx as usize);
            }
        }
        let top = (usize::from(image_blur)..n).filter(|&i| layers[i].depth == 0);
        self.encode_level(
            &mut enc,
            &lv,
            &mut plan,
            top,
            (&t._acc, &t.acc_view),
            clear,
            blur,
        );
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("present"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: view.unwrap_or(&t.out_view),
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(if self.transparent {
                            wgpu::Color::TRANSPARENT
                        } else {
                            wgpu::Color::BLACK
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                    depth_slice: None,
                })],
                ..Default::default()
            });
            pass.set_pipeline(if self.checker {
                &self.present_checker_pipe
            } else if self.transparent {
                &self.present_straight_pipe
            } else {
                &self.present_pipe
            });
            pass.set_bind_group(0, &t.present_group, &[]);
            pass.draw(0..3, 0..1);
        }
        self.queue.submit([enc.finish()]);
        self.plan = plan;
    }

    /// Layer `i`'s effects, ping-ponging between its two intermediates from A (which already holds its upright picture); effect uniform slots
    /// from `j`. Returns which intermediate holds the result.
    fn encode_chain(
        &self,
        enc: &mut wgpu::CommandEncoder,
        i: usize,
        l: &Layer,
        mut j: usize,
    ) -> u8 {
        // both blocks of effect use j: the bind group already points the parameter block PARAMS_OFFSET past the frame block
        let fx_offsets = |j: usize| [(j * fx::FX_STRIDE) as u32; 2];
        let fs = self.fx_slots[i].as_ref().expect("effect slot");
        let mut cur = 0usize;
        for (k, e) in l.effects.iter().enumerate() {
            let pipes = &self.fx_pipes[e.fx.0 as usize].pipes;
            let set = if self.needs_pass_set(e) {
                fs.passes.get(k).and_then(Option::as_ref)
            } else {
                None
            };
            match set {
                // format 2: each pass into its own target, the last into the next intermediate
                Some(ps) => {
                    for (p, pipe) in pipes.iter().enumerate() {
                        let target = ps.views.get(p).unwrap_or(&fs.views[1 - cur]);
                        let offs = fx_offsets(j);
                        pass_to(enc, "effect pass", target, &mut |pass| {
                            pass.set_pipeline(pipe);
                            pass.set_bind_group(0, &ps.groups[p], &offs);
                            pass.draw(0..3, 0..1);
                        });
                        j += 1;
                    }
                }
                None => {
                    let offs = fx_offsets(j);
                    pass_to(enc, "effect", &fs.views[1 - cur], &mut |pass| {
                        pass.set_pipeline(&pipes[0]);
                        pass.set_bind_group(0, &fs.read[cur], &offs);
                        pass.draw(0..3, 0..1);
                    });
                    j += pipes.len();
                }
            }
            cur = 1 - cur;
        }
        cur as u8
    }

    /// Draws layer `i` as placed: its effect result, a nested clip's picture, or its own picture.
    fn draw_layer(&self, pass: &mut wgpu::RenderPass, layers: &[Layer], plan: &[Plan], i: usize) {
        let off = [(i * self.stride) as u32];
        if !layers[i].effects.is_empty() {
            let fs = self.fx_slots[i].as_ref().expect("effect slot");
            pass.set_pipeline(&self.premul_pipe);
            pass.set_bind_group(0, &fs.place[plan[i].last as usize], &off);
        } else if matches!(layers[i].pixels, Pixels::Group) {
            pass.set_pipeline(&self.premul_pipe);
            pass.set_bind_group(0, &self.groups[plan[i].group as usize].group, &off);
        } else if matches!(layers[i].pixels, Pixels::Accumulation) {
            return; // an adjustment layer without effects changes nothing
        } else {
            let slot = &self.slots[i];
            pass.set_pipeline(match slot.kind {
                Kind::Rgba => &self.rgba_pipe,
                Kind::Yuv => &self.layer_pipe,
            });
            pass.set_bind_group(0, slot.group.as_ref().expect("bind group"), &off);
        }
        pass.draw(0..6, 0..1);
    }

    /// One level of the stack (the top, or a nested clip's own layers) into `target`: the transitions' pictures first, then one layers pass. A
    /// layer with a blend mode, or an adjustment layer, ends the pass, reads a copy of what is accumulated, and the pass resumes (`Load`).
    #[allow(clippy::too_many_arguments)]
    fn encode_level(
        &self,
        enc: &mut wgpu::CommandEncoder,
        lv: &Level,
        plan: &mut [Plan],
        members: impl Iterator<Item = usize> + Clone,
        target: (&wgpu::Texture, &wgpu::TextureView),
        clear: wgpu::Color,
        backdrop: bool,
    ) {
        let layers = lv.layers;
        let n = lv.n;
        let fx_offsets = |j: usize| [(j * fx::FX_STRIDE) as u32; 2];
        // Transitions: the outgoing layer and the incoming one, each into its own output-sized target.
        for i in members.clone() {
            if let Some(from) = (lv.trans_from)(i) {
                let tt = self.trans[plan[i].trans as usize]
                    .as_ref()
                    .expect("transition targets");
                // with no outgoing layer the target stays clear: the transition runs from an empty picture
                pass_to(enc, "transition from", &tt.views[0], &mut |pass| {
                    if let Some(from) = from {
                        self.draw_layer(pass, layers, plan, from)
                    }
                });
                pass_to(enc, "transition to", &tt.views[1], &mut |pass| {
                    self.draw_layer(pass, layers, plan, i)
                });
            }
        }
        let (tex, view) = target;
        let mut pass = Some(begin_pass(enc, view, wgpu::LoadOp::Clear(clear)));
        if backdrop {
            let bd = self.backdrop.as_ref().expect("backdrop");
            let p = pass.as_mut().expect("pass");
            p.set_pipeline(&self.copy_pipe);
            p.set_bind_group(0, &bd.group_up, &[]);
            p.draw(0..3, 0..1);
        }
        let t = self.target.as_ref().expect("target");
        let size = wgpu::Extent3d {
            width: t.w,
            height: t.h,
            depth_or_array_layers: 1,
        };
        // A software rasterizer pays for every texture sample: RGBA layers (titles, and every imported video frame on the web) take the
        // one-sample pipeline, YUV planes the full one.
        for i in members {
            let l = &layers[i];
            let blended = (1..=8).contains(&l.blend);
            if (lv.trans_from)(i).is_some() {
                let tr = l.transition.expect("transition");
                let tt = self.trans[plan[i].trans as usize]
                    .as_ref()
                    .expect("transition targets");
                let passes: usize = l
                    .effects
                    .iter()
                    .map(|e| self.fx_pipes[e.fx.0 as usize].pipes.len())
                    .sum();
                let p = pass.as_mut().expect("pass");
                p.set_pipeline(&self.fx_pipes[tr.fx.0 as usize].pipes[0]);
                p.set_bind_group(0, &tt.read, &fx_offsets(plan[i].fx as usize + passes));
                p.draw(0..3, 0..1);
                continue;
            }
            if plan[i].outgoing {
                continue; // the outgoing picture of a transition: drawn by it
            }
            let adjust = matches!(l.pixels, Pixels::Accumulation);
            if adjust && l.effects.is_empty() {
                continue;
            }
            if !adjust && !blended {
                self.draw_layer(pass.as_mut().expect("pass"), layers, plan, i);
                continue;
            }
            let Some(bt) = t.blend.as_ref() else {
                self.draw_layer(pass.as_mut().expect("pass"), layers, plan, i);
                continue;
            };
            drop(pass.take()); // ends the pass: the copy and the next passes need the encoder
            if adjust {
                // an adjustment layer (M4 T2-03): its picture is what is accumulated so far at this level
                enc.copy_texture_to_texture(tex.as_image_copy(), bt.copy.as_image_copy(), size);
                let fs = self.fx_slots[i].as_ref().expect("effect slot");
                pass_to(enc, "adjustment source", &fs.views[0], &mut |pass| {
                    pass.set_pipeline(&self.premul_pipe);
                    pass.set_bind_group(0, &bt.adj_group, &[((n + i) * self.stride) as u32]);
                    pass.draw(0..6, 0..1);
                });
                plan[i].last = self.encode_chain(enc, i, l, plan[i].fx as usize);
            }
            if blended {
                enc.copy_texture_to_texture(tex.as_image_copy(), bt.copy.as_image_copy(), size);
                {
                    let mut p = begin_pass(
                        enc,
                        &bt.layer_view,
                        wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    );
                    self.draw_layer(&mut p, layers, plan, i);
                }
                {
                    // every pixel is written, so nothing needs loading
                    let mut p =
                        begin_pass(enc, view, wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT));
                    p.set_pipeline(&self.blend_pipe);
                    p.set_bind_group(0, &bt.group, &[(i * self.stride) as u32]);
                    p.draw(0..3, 0..1);
                }
                pass = Some(begin_pass(enc, view, wgpu::LoadOp::Load));
            } else {
                let mut p = begin_pass(enc, view, wgpu::LoadOp::Load);
                self.draw_layer(&mut p, layers, plan, i);
                pass = Some(p);
            }
        }
    }

    /// Render and read the frame back as tightly packed sRGB RGBA8 into `out` (`width * height * 4` bytes; `out` is cleared and reused, so a
    /// steady-state export loop allocates nothing). Async because browsers cannot block on the GPU: it uses `map_async`, which on the web
    /// resolves from the event loop. On native it completes on first poll. Do not run two readbacks at once (it takes `&mut self`) and do not
    /// drop the future after it started; await it to completion.
    pub async fn read_rgba8_into(
        &mut self,
        width: u32,
        height: u32,
        layers: &[Layer<'_>],
        out: &mut Vec<u8>,
    ) -> Result<(), wgpu::BufferAsyncError> {
        self.read_rgba8_into_with(width, height, layers, out, || std::future::ready(()))
            .await
    }

    /// [`Compositor::read_rgba8_into`] with a hook that gives the host event loop a turn while the map is pending (`yield_to_host`: in the browser a
    /// `MessageChannel` round trip; WebGL2 only completes the map when the device is polled again). Required on the web, where the plain version would spin.
    pub async fn read_rgba8_into_with<Y: Future<Output = ()>>(
        &mut self,
        width: u32,
        height: u32,
        layers: &[Layer<'_>],
        out: &mut Vec<u8>,
        mut yield_to_host: impl FnMut() -> Y,
    ) -> Result<(), wgpu::BufferAsyncError> {
        self.render(width, height, layers);
        let bpr = (width * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let need = (bpr * height) as u64;
        if self.readback.as_ref().is_none_or(|(_, cap)| *cap < need) {
            self.readback = Some((
                self.device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("readback"),
                    size: need,
                    usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                    mapped_at_creation: false,
                }),
                need,
            ));
            self.stats.buffers += 1;
        }
        let buf = self.readback.as_ref().expect("readback").0.clone();
        let tex = &self.target.as_ref().expect("target").out;
        let mut enc = self.device.create_command_encoder(&Default::default());
        enc.copy_texture_to_buffer(
            tex.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buf,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(bpr),
                    rows_per_image: Some(height),
                },
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        self.queue.submit([enc.finish()]);
        let done = Arc::new(AtomicU8::new(0)); // 0 pending, 1 mapped, 2 failed
        let cb = done.clone();
        buf.slice(..need).map_async(wgpu::MapMode::Read, move |r| {
            cb.store(if r.is_ok() { 1 } else { 2 }, Ordering::Release);
        });
        // Native: block on the device. Web: the WebGPU backend fires the callback from a promise, the WebGL2 backend only when the device is polled,
        // so poll and give the host a turn of its event loop between polls.
        loop {
            #[cfg(not(target_arch = "wasm32"))]
            let _ = self.device.poll(wgpu::PollType::Wait);
            #[cfg(target_arch = "wasm32")]
            let _ = self.device.poll(wgpu::PollType::Poll);
            match done.load(Ordering::Acquire) {
                1 => break,
                2 => return Err(wgpu::BufferAsyncError),
                _ => yield_to_host().await,
            }
        }
        {
            let data = buf.slice(..need).get_mapped_range();
            out.clear();
            let row = (width * 4) as usize;
            for r in data.chunks(bpr as usize).take(height as usize) {
                out.extend_from_slice(&r[..row]);
            }
        }
        buf.unmap();
        Ok(())
    }

    /// Blocking readback for native callers and tests.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn render_to_rgba8(&mut self, width: u32, height: u32, layers: &[Layer]) -> Vec<u8> {
        let mut out = Vec::new();
        pollster::block_on(self.read_rgba8_into(width, height, layers, &mut out))
            .expect("map readback");
        out
    }
}

/// One process-wide GPU per backend set: the instance, adapter, device and queue are created on first use and never dropped.
/// Why: tearing a wgpu instance/device down while other threads (parallel tests) create or use theirs races inside Mesa's llvmpipe/lavapipe and EGL
/// (shared display, rasteriser thread pool) and crashed CI with SIGSEGV; one long-lived device has no such lifecycle.
#[cfg(not(target_arch = "wasm32"))]
struct SharedGpu {
    _instance: wgpu::Instance,
    adapter: wgpu::Adapter,
    device: wgpu::Device,
    queue: wgpu::Queue,
    info: wgpu::AdapterInfo,
}

#[cfg(not(target_arch = "wasm32"))]
fn shared_gpu(backends: wgpu::Backends) -> Option<&'static SharedGpu> {
    use std::collections::HashMap;
    use std::sync::OnceLock;
    type Cache = Mutex<HashMap<u32, Option<&'static SharedGpu>>>;
    static GPUS: OnceLock<Cache> = OnceLock::new();
    let mut map = GPUS.get_or_init(Default::default).lock().unwrap();
    *map.entry(backends.bits()).or_insert_with(|| {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends,
            ..Default::default()
        });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::LowPower,
            force_fallback_adapter: false,
            compatible_surface: None,
        }))
        .ok()?;
        let info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("overcut headless"),
            required_limits:
                wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits()),
            ..Default::default()
        }))
        .ok()?;
        // Leaked on purpose: lives (and is never torn down) for the whole process.
        Some(&*Box::leak(Box::new(SharedGpu {
            _instance: instance,
            adapter,
            device,
            queue,
            info,
        })))
    })
}

/// Native helper: a [`Compositor`] on the process-wide headless device for `backends`, choosing the accumulation format from the adapter
/// (or `force_accum`). Compositors made here share one device (see [`SharedGpu`]); each owns its own textures and buffers.
/// `None` when no adapter exists (CI containers without a GPU or software driver).
#[cfg(not(target_arch = "wasm32"))]
pub fn headless_compositor_with(
    backends: wgpu::Backends,
    force_accum: Option<AccumFormat>,
) -> Option<(Compositor, wgpu::AdapterInfo)> {
    let g = shared_gpu(backends)?;
    let accum = force_accum.unwrap_or_else(|| AccumFormat::for_adapter(&g.adapter));
    Some((
        Compositor::new(g.device.clone(), g.queue.clone(), accum),
        g.info.clone(),
    ))
}

/// [`headless_compositor_with`] with runtime format selection.
#[cfg(not(target_arch = "wasm32"))]
pub fn headless_compositor(backends: wgpu::Backends) -> Option<(Compositor, wgpu::AdapterInfo)> {
    headless_compositor_with(backends, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_blur_targets_follow_the_shape_not_the_size_of_the_output() {
        // Preview and export (different sizes, one shape) blur by the same fraction of the picture.
        assert_eq!(backdrop_size(360, 640), backdrop_size(1080, 1920));
        assert_eq!(backdrop_size(1920, 1080), (48, 27));
        assert_eq!(backdrop_size(1080, 1920), (27, 48));
        assert_eq!(
            backdrop_size(40, 22),
            (40, 22),
            "never above the output itself"
        );
        assert_eq!(backdrop_size(1, 1), (1, 1));
        assert_eq!(backdrop_size(5000, 3), (48, 1));
    }

    #[test]
    fn a_bottom_layer_that_fills_the_output_hides_the_backdrop() {
        let layer = |center: [f32; 2], scale: [f32; 2], rotation: f32, opacity: f32| Layer {
            width: 160,
            height: 90,
            pixels: Pixels::Resident,
            center,
            scale,
            rotation,
            opacity,
            display_rotation: 0,
            crop: [0.0; 4],
            flip: [false; 2],
            effects: &[],
            transition: None,
            blend: 0,
            depth: 0,
        };
        assert!(layer_covers_output(
            &layer([80.0, 45.0], [1.0, 1.0], 0.0, 1.0),
            160,
            90
        ));
        assert!(layer_covers_output(
            &layer([80.0, 45.0], [2.0, 2.0], 0.0, 1.0),
            100,
            100
        ));
        assert!(
            !layer_covers_output(&layer([80.0, 45.0], [0.5, 0.5], 0.0, 1.0), 160, 90),
            "smaller"
        );
        assert!(
            !layer_covers_output(&layer([100.0, 45.0], [1.0, 1.0], 0.0, 1.0), 160, 90),
            "moved"
        );
        assert!(
            !layer_covers_output(&layer([80.0, 45.0], [1.0, 1.0], 0.0, 0.5), 160, 90),
            "see-through"
        );
        assert!(
            !layer_covers_output(&layer([80.0, 45.0], [1.0, 1.0], 0.3, 1.0), 160, 90),
            "turned"
        );
        let mut cropped = layer([80.0, 45.0], [1.0, 1.0], 0.0, 1.0);
        cropped.crop = [0.1, 0.0, 0.0, 0.0];
        assert!(!layer_covers_output(&cropped, 160, 90), "cropped");
        // a 16:9 picture on a 9:16 output does not cover it
        assert!(!layer_covers_output(
            &layer([45.0, 80.0], [90.0 / 160.0, 90.0 / 160.0], 0.0, 1.0),
            90,
            160
        ));
    }

    #[test]
    fn external_copy_never_exceeds_the_source() {
        use super::external_copy_extent as ext;
        assert_eq!(ext((160, 120), (160, 120)), Some((160, 120)));
        assert_eq!(
            ext((160, 120), (320, 180)),
            Some((160, 120)),
            "a bigger source is cropped, never overrun"
        );
        assert_eq!(
            ext((320, 180), (160, 120)),
            Some((160, 120)),
            "a smaller source is copied whole"
        );
        assert_eq!(
            ext((160, 120), (0, 0)),
            None,
            "a closed frame reports size 0"
        );
        assert_eq!(ext((0, 120), (160, 120)), None);
    }

    use super::visible_rect;

    #[test]
    fn visible_rect_is_the_whole_picture_without_a_crop() {
        let (c, h) = visible_rect([100.0, 50.0], 40.0, 20.0, [2.0, 2.0], 0.7, [0.0; 4]);
        assert_eq!(c, [100.0, 50.0]);
        assert_eq!(h, [40.0, 20.0]);
    }

    #[test]
    fn crop_shrinks_the_rect_and_shifts_its_centre_along_the_rotated_axes() {
        // Remove the left half of an 80 x 20 picture: 40 wide, centred 20 px right of the picture centre.
        let (c, h) = visible_rect(
            [0.0, 0.0],
            40.0,
            10.0,
            [2.0, 2.0],
            0.0,
            [0.5, 0.0, 0.0, 0.0],
        );
        assert_eq!((c, h), ([20.0, 0.0], [20.0, 10.0]));
        // Rotated a quarter turn clockwise, "right" points down the screen.
        let (c, _) = visible_rect(
            [0.0, 0.0],
            40.0,
            10.0,
            [2.0, 2.0],
            std::f32::consts::FRAC_PI_2,
            [0.5, 0.0, 0.0, 0.0],
        );
        assert!(c[0].abs() < 1e-4 && (c[1] - 20.0).abs() < 1e-4, "{c:?}");
    }
}
