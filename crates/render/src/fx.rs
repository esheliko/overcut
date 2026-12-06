//! Effects and transitions on the GPU (EF-20, ADR 0022). An effect chain runs in the layer's own space: the layer's picture is drawn upright
//! (display rotation, crop and mirror applied, YCbCr decoded) at its on-screen size into an intermediate, each effect is one full-target pass
//! ping-ponging between two intermediates, and the result is placed like any layer (centre, scale, rotation, opacity). A transition draws the
//! outgoing (the layer below) and incoming layers into two output-sized targets and blends its pass into the accumulation.
//!
//! Every effect module has the same bind group layout (`app_fx::shader`): two uniform blocks (frame, params) at dynamic offsets into one buffer,
//! two textures, a sampler and the `oc_lut` data texture. All targets and bind groups persist across frames; a steady-state frame creates no GPU
//! objects.
//!
//! Format 2 (ADR 0022 amendment 1): an effect of several passes runs each pass into its own target (at the pass's scale of the layer's
//! intermediate size), reading the chain's input (`oc_src`) and the pass before (`oc_prev`); its last pass writes the chain's next intermediate
//! as a one-pass effect does. A LUT (`Compositor::create_lut`) is an RGBA16F texture read with exact loads; a use binds it with `FxUse::lut`.

use crate::Compositor;
use app_fx::shader::{pass_size, FrameBlock, FRAME_BYTES, PARAMS_BYTES, PARAMS_OFFSET};
use app_fx::{Effect, Kind, Lut, PARAM_FLOATS};
use std::num::NonZeroU64;

/// An effect or transition the compositor has compiled ([`Compositor::register_effect`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct FxHandle(pub(crate) u32);

/// A LUT uploaded to the GPU ([`Compositor::create_lut`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct LutHandle(pub(crate) u32);

/// One use of an effect on a layer (or of a transition into it): the packed parameters (`app_fx::Effect::pack_params`), the clip-local time in
/// seconds, for a transition its progress 0..1, and the LUT its `lut` parameter reads (none: identity; a LUT of other dims than the parameter's
/// is ignored).
#[derive(Clone, Copy, Debug)]
pub struct FxUse {
    pub fx: FxHandle,
    pub params: [f32; PARAM_FLOATS],
    pub time: f32,
    pub progress: f32,
    pub lut: Option<LutHandle>,
}

impl FxUse {
    pub fn new(fx: FxHandle, params: [f32; PARAM_FLOATS]) -> Self {
        FxUse {
            fx,
            params,
            time: 0.0,
            progress: 0.0,
            lut: None,
        }
    }
}

pub(crate) struct FxPipe {
    id: String,
    version: String,
    pub(crate) kind: Kind,
    /// The manifest's bleed (fraction of the picture height the effect may draw outside it).
    pub(crate) bleed: f32,
    /// One pipeline per pass (a transition and a one-pass effect: one), with the pass's scale.
    pub(crate) pipes: Vec<wgpu::RenderPipeline>,
    pub(crate) scales: Vec<f64>,
    /// The `lut` parameter's dims, if the effect has one.
    pub(crate) lut_dims: Option<u8>,
}

/// A LUT's texture and what the shader needs to read it (`FrameBlock::lut`). `gen` changes when the texture is replaced (a new size), so bind
/// groups that point at the old one are rebuilt.
pub(crate) struct LutTex {
    _tex: wgpu::Texture,
    view: wgpu::TextureView,
    w: u32,
    h: u32,
    pub(crate) info: [f32; 3],
    dims: u8,
    gen: u64,
}

/// The extra targets and bind groups of one multi-pass or LUT-reading effect at one position in a layer's chain. Rebuilt when the effect, the
/// side of the ping-pong it reads, or its LUT texture changes (the slot itself is rebuilt with the layer's size).
pub(crate) struct PassSet {
    key: (u32, u8, Option<(u32, u64)>),
    _tex: Vec<wgpu::Texture>,
    /// Targets of passes 0..P-1 (the last pass writes the chain's next intermediate).
    pub(crate) views: Vec<wgpu::TextureView>,
    /// One per pass: input, previous pass, LUT.
    pub(crate) groups: Vec<wgpu::BindGroup>,
}

/// A layer's two intermediates (A, B) at its on-screen size, the groups that read each as an effect input, and the groups that place each as the
/// layer (layer bind group layout, so the composite is an ordinary layer draw).
pub(crate) struct FxSlot {
    pub(crate) w: u32,
    pub(crate) h: u32,
    _tex: [wgpu::Texture; 2],
    pub(crate) views: [wgpu::TextureView; 2],
    pub(crate) read: [wgpu::BindGroup; 2],
    pub(crate) place: [wgpu::BindGroup; 2],
    gens: (u64, u64),
    /// Per effect position in the chain: its [`PassSet`] when it has more than one pass or reads a LUT.
    pub(crate) passes: Vec<Option<PassSet>>,
}

/// A transition's two output-sized targets (outgoing, incoming) and the group that reads both.
pub(crate) struct TransTarget {
    w: u32,
    h: u32,
    _tex: [wgpu::Texture; 2],
    pub(crate) views: [wgpu::TextureView; 2],
    pub(crate) read: wgpu::BindGroup,
    gen: u64,
}

/// Bytes between two effect uses in the effect uniform buffer: the frame block at 0, the parameter block at [`PARAMS_OFFSET`].
pub(crate) const FX_STRIDE: usize = 512;

pub(crate) fn fx_bind_group_layout(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    let ubo = |binding, size| wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: true,
            min_binding_size: NonZeroU64::new(size),
        },
        count: None,
    };
    let tex = |binding| wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    };
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("effect"),
        entries: &[
            ubo(0, FRAME_BYTES),
            ubo(1, PARAMS_BYTES),
            tex(2),
            tex(3),
            wgpu::BindGroupLayoutEntry {
                binding: 4,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
            tex(5),
        ],
    })
}

pub(crate) fn make_fx_ubuf(device: &wgpu::Device, slots: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("effect uniforms"),
        size: (slots.max(1) * FX_STRIDE) as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

/// The on-screen size of a layer's visible picture in whole pixels (its effect chain's resolution), from the placed half size.
pub fn fx_target_size(half: [f32; 2], max: u32) -> (u32, u32) {
    let side = |v: f32| ((v.abs() * 2.0).round() as u32).clamp(1, max.max(1));
    (side(half[0]), side(half[1]))
}

/// The LUT texture's format: RGBA16F is sampleable on every backend (WebGL2 core) and holds LUT values to about 1/2000.
pub(crate) const LUT_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

/// `x` as an IEEE half float (round to nearest even; overflow to infinity, tiny values to zero).
pub(crate) fn f16_bits(x: f32) -> u16 {
    let b = x.to_bits();
    let sign = ((b >> 16) & 0x8000) as u16;
    let exp = ((b >> 23) & 0xff) as i32;
    let man = b & 0x7f_ffff;
    if exp == 0xff {
        return sign | 0x7c00 | if man != 0 { 0x200 } else { 0 };
    }
    let e = exp - 127 + 15;
    if e >= 0x1f {
        return sign | 0x7c00;
    }
    if e <= 0 {
        if e < -10 {
            return sign;
        }
        let m = man | 0x80_0000;
        let shift = (14 - e) as u32;
        let half = 1u32 << (shift - 1);
        let mut v = m >> shift;
        let rest = m & ((1 << shift) - 1);
        if rest > half || (rest == half && v & 1 == 1) {
            v += 1;
        }
        return sign | v as u16;
    }
    let mut v = ((e as u32) << 10) | (man >> 13);
    let rest = man & 0x1fff;
    if rest > 0x1000 || (rest == 0x1000 && v & 1 == 1) {
        v += 1; // may carry into the exponent: still correct (rounds up to the next power of two or to infinity)
    }
    sign | v as u16
}

/// A 1 x 1 LUT texture bound where no LUT is (its `FrameBlock::lut` is 0, so the helpers never read it).
pub(crate) fn dummy_lut(device: &wgpu::Device) -> (wgpu::Texture, wgpu::TextureView) {
    let t = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("no lut"),
        size: wgpu::Extent3d {
            width: 1,
            height: 1,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: LUT_FORMAT,
        usage: wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let v = t.create_view(&Default::default());
    (t, v)
}

/// The transparent margin (pixels on every side) a chain with total `bleed` needs around a picture `h` pixels high: the bleed plus one pixel, so
/// the placed quad's own edge is always transparent (rasterisers differ in which edge pixels a rotated quad covers; a transparent edge hides that).
/// No bleed, no margin. At most `room`.
pub fn fx_margin(bleed: f32, h: u32, room: u32) -> u32 {
    if bleed <= 0.0 {
        return 0;
    }
    ((bleed * h as f32).ceil() as u32 + 1).min(room)
}

impl Compositor {
    /// Compiles `e` (once per id and version) and returns its handle. Pipelines are kept for the compositor's life. Effects run with a plain
    /// write into an intermediate; transitions blend premultiplied over the accumulation.
    pub fn register_effect(&mut self, e: &Effect) -> FxHandle {
        let (id, version) = (&e.manifest.id, &e.manifest.version);
        if let Some(i) = self
            .fx_pipes
            .iter()
            .position(|p| &p.id == id && &p.version == version)
        {
            return FxHandle(i as u32);
        }
        let module = self
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(id),
                source: wgpu::ShaderSource::Wgsl(e.wgsl().into()),
            });
        let blend = match e.kind() {
            Kind::Effect => None,
            Kind::Transition => Some(crate::PREMULTIPLIED),
        };
        let passes = e.manifest.pass_list();
        let pipes = (0..passes.len())
            .map(|k| {
                let entry = app_fx::shader::fragment_entry(k);
                self.device
                    .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                        label: Some(id),
                        layout: Some(&self.fx_layout),
                        vertex: wgpu::VertexState {
                            module: &module,
                            entry_point: Some("oc_vs"),
                            compilation_options: Default::default(),
                            buffers: &[],
                        },
                        fragment: Some(wgpu::FragmentState {
                            module: &module,
                            entry_point: Some(&entry),
                            compilation_options: Default::default(),
                            targets: &[Some(wgpu::ColorTargetState {
                                format: self.accum.texture_format(),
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
            })
            .collect();
        self.fx_pipes.push(FxPipe {
            id: id.clone(),
            version: version.clone(),
            kind: e.kind(),
            bleed: e.manifest.bleed as f32,
            pipes,
            scales: passes.iter().map(|p| p.scale).collect(),
            lut_dims: e.manifest.lut_dims(),
        });
        FxHandle((self.fx_pipes.len() - 1) as u32)
    }

    /// Number of compiled effects (each [`Compositor::register_effect`] of a new id/version adds one).
    pub fn effect_count(&self) -> usize {
        self.fx_pipes.len()
    }

    /// Uploads a LUT (format 2's `lut` parameter) and returns its handle; bind it to an effect use with [`FxUse::lut`].
    pub fn create_lut(&mut self, lut: &Lut) -> LutHandle {
        let t = self.lut_texture(lut);
        let free = self.luts.iter().position(Option::is_none);
        let i = free.unwrap_or(self.luts.len());
        if free.is_none() {
            self.luts.push(None);
        }
        self.luts[i] = Some(t);
        LutHandle(i as u32)
    }

    /// Replaces a LUT's data (a curves edit, a different file). Same layout: written in place, no new GPU object; otherwise a new texture.
    pub fn update_lut(&mut self, h: LutHandle, lut: &Lut) {
        let (w, hh, _) = lut.layout();
        match self.luts.get(h.0 as usize).and_then(Option::as_ref) {
            Some(t) if t.w == w && t.h == hh => {
                self.write_lut(&t._tex, lut);
                let t = self.luts[h.0 as usize].as_mut().expect("lut");
                t.info = lut_info(lut);
                t.dims = lut.dims;
            }
            _ => {
                let t = self.lut_texture(lut);
                if let Some(slot) = self.luts.get_mut(h.0 as usize) {
                    *slot = Some(t);
                }
            }
        }
    }

    /// Frees a LUT. Uses that still name it read no LUT (identity).
    pub fn remove_lut(&mut self, h: LutHandle) {
        if let Some(slot) = self.luts.get_mut(h.0 as usize) {
            *slot = None;
        }
    }

    fn write_lut(&self, tex: &wgpu::Texture, lut: &Lut) {
        let (w, h, _) = lut.layout();
        let bytes: Vec<u8> = lut
            .texels()
            .iter()
            .flat_map(|v| f16_bits(*v).to_le_bytes())
            .collect();
        self.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &bytes,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(w * 8),
                rows_per_image: Some(h),
            },
            wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
    }

    fn lut_texture(&mut self, lut: &Lut) -> LutTex {
        let (w, h, _) = lut.layout();
        let tex = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("lut"),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: LUT_FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        self.write_lut(&tex, lut);
        self.stats.textures += 1;
        self.lut_gen += 1;
        LutTex {
            view: tex.create_view(&Default::default()),
            _tex: tex,
            w,
            h,
            info: lut_info(lut),
            dims: lut.dims,
            gen: self.lut_gen,
        }
    }

    /// The LUT `u` reads: its handle's texture, when it exists and has the dims the effect's `lut` parameter wants.
    pub(crate) fn bound_lut(&self, u: &FxUse) -> Option<&LutTex> {
        let dims = self.fx_pipes[u.fx.0 as usize].lut_dims?;
        let t = self.luts.get(u.lut?.0 as usize)?.as_ref()?;
        (t.dims == dims).then_some(t)
    }

    /// Whether effect use `u` needs its own targets and bind groups ([`PassSet`]): more than one pass, or a LUT.
    pub(crate) fn needs_pass_set(&self, u: &FxUse) -> bool {
        self.fx_pipes[u.fx.0 as usize].pipes.len() > 1 || self.bound_lut(u).is_some()
    }

    /// The [`PassSet`] of the effect at position `k` of layer `i`'s chain, which reads intermediate `cur` (rebuilt only when its key changes).
    pub(crate) fn ensure_pass_set(&mut self, i: usize, k: usize, u: &FxUse, cur: usize) {
        let lut = self.bound_lut(u).map(|t| (u.lut.map_or(0, |h| h.0), t.gen));
        let key = (u.fx.0, cur as u8, lut);
        let Some(fs) = self.fx_slots[i].as_ref() else {
            return;
        };
        if fs
            .passes
            .get(k)
            .and_then(Option::as_ref)
            .is_some_and(|p| p.key == key)
        {
            return;
        }
        let scales = self.fx_pipes[u.fx.0 as usize].scales.clone();
        let n = scales.len();
        let (texs, views): (Vec<_>, Vec<_>) = scales[..n - 1]
            .iter()
            .map(|&s| {
                let (w, h) = pass_size(fs.w, fs.h, s);
                self.fx_texture("effect pass", w, h)
            })
            .unzip();
        let lut_view = self.bound_lut(u).map_or(&self.dummy_lut.1, |t| &t.view);
        let groups: Vec<_> = (0..n)
            .map(|p| {
                let prev = if p == 0 {
                    &fs.views[cur]
                } else {
                    &views[p - 1]
                };
                self.fx_read_group(&fs.views[cur], prev, lut_view)
            })
            .collect();
        self.stats.textures += texs.len() as u64;
        self.stats.bind_groups += groups.len() as u64;
        let set = PassSet {
            key,
            _tex: texs,
            views,
            groups,
        };
        let fs = self.fx_slots[i].as_mut().expect("effect slot");
        if fs.passes.len() <= k {
            fs.passes.resize_with(k + 1, || None);
        }
        fs.passes[k] = Some(set);
    }

    pub(crate) fn ensure_fx_uniforms(&mut self, uses: usize) {
        if uses <= self.fx_ubuf_cap {
            return;
        }
        self.fx_ubuf_cap = uses.next_power_of_two();
        self.fx_ubuf = make_fx_ubuf(&self.device, self.fx_ubuf_cap);
        self.fx_ubuf_gen += 1;
        self.stats.buffers += 1;
    }

    /// Writes effect use `j`'s frame and parameter blocks into the staging bytes.
    pub(crate) fn stage_fx(&mut self, j: usize, frame: FrameBlock, params: &[f32; PARAM_FLOATS]) {
        let at = j * FX_STRIDE;
        if self.fx_scratch.len() < at + FX_STRIDE {
            self.fx_scratch.resize(at + FX_STRIDE, 0);
        }
        let f = frame.to_floats();
        for (k, v) in f.iter().enumerate() {
            self.fx_scratch[at + k * 4..at + k * 4 + 4].copy_from_slice(&v.to_le_bytes());
        }
        let p = at + PARAMS_OFFSET as usize;
        for (k, v) in params.iter().enumerate() {
            self.fx_scratch[p + k * 4..p + k * 4 + 4].copy_from_slice(&v.to_le_bytes());
        }
    }

    pub(crate) fn fx_texture(
        &self,
        label: &str,
        w: u32,
        h: u32,
    ) -> (wgpu::Texture, wgpu::TextureView) {
        let t = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.accum.texture_format(),
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let v = t.create_view(&Default::default());
        (t, v)
    }

    fn fx_read_group(
        &self,
        a: &wgpu::TextureView,
        b: &wgpu::TextureView,
        lut: &wgpu::TextureView,
    ) -> wgpu::BindGroup {
        let ubo = |binding, offset: u64, size: u64| wgpu::BindGroupEntry {
            binding,
            resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                buffer: &self.fx_ubuf,
                offset,
                size: NonZeroU64::new(size),
            }),
        };
        self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("effect input"),
            layout: &self.fx_bgl,
            entries: &[
                ubo(0, 0, FRAME_BYTES),
                ubo(1, PARAMS_OFFSET, PARAMS_BYTES),
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(a),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(b),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::TextureView(lut),
                },
            ],
        })
    }

    /// Layer `i`'s intermediates at `w` x `h`, rebuilt only when the size changes or a uniform buffer they point at was replaced.
    pub(crate) fn ensure_fx_slot(&mut self, i: usize, w: u32, h: u32) {
        while self.fx_slots.len() <= i {
            self.fx_slots.push(None);
        }
        let gens = (self.ubuf_gen, self.fx_ubuf_gen);
        if self.fx_slots[i]
            .as_ref()
            .is_some_and(|s| s.w == w && s.h == h && s.gens == gens)
        {
            return;
        }
        let (ta, va) = self.fx_texture("effect a", w, h);
        let (tb, vb) = self.fx_texture("effect b", w, h);
        // one-pass effects: `oc_prev` is the input too; no LUT
        let read = [
            self.fx_read_group(&va, &va, &self.dummy_lut.1),
            self.fx_read_group(&vb, &vb, &self.dummy_lut.1),
        ];
        let place = [self.layer_group(&va), self.layer_group(&vb)];
        self.stats.textures += 2;
        self.stats.bind_groups += 4;
        self.fx_slots[i] = Some(FxSlot {
            w,
            h,
            _tex: [ta, tb],
            views: [va, vb],
            read,
            place,
            gens,
            passes: Vec::new(),
        });
    }

    /// Transition `k`'s two output-sized targets.
    pub(crate) fn ensure_trans(&mut self, k: usize, w: u32, h: u32) {
        while self.trans.len() <= k {
            self.trans.push(None);
        }
        let gen = self.fx_ubuf_gen;
        if self.trans[k]
            .as_ref()
            .is_some_and(|t| t.w == w && t.h == h && t.gen == gen)
        {
            return;
        }
        let (ta, va) = self.fx_texture("transition from", w, h);
        let (tb, vb) = self.fx_texture("transition to", w, h);
        let read = self.fx_read_group(&va, &vb, &self.dummy_lut.1);
        self.stats.textures += 2;
        self.stats.bind_groups += 1;
        self.trans[k] = Some(TransTarget {
            w,
            h,
            _tex: [ta, tb],
            views: [va, vb],
            read,
            gen,
        });
    }
}

/// What the shader needs to read `lut` (`FrameBlock::lut`): entries per side, per-row count, dims.
fn lut_info(lut: &Lut) -> [f32; 3] {
    let (_, _, cols) = lut.layout();
    [lut.size as f32, cols as f32, f32::from(lut.dims)]
}

#[cfg(test)]
mod tests {
    use super::f16_bits;

    #[test]
    fn half_floats_round_to_nearest() {
        assert_eq!(f16_bits(0.0), 0);
        assert_eq!(f16_bits(1.0), 0x3c00);
        assert_eq!(f16_bits(-2.0), 0xc000);
        assert_eq!(f16_bits(0.5), 0x3800);
        assert_eq!(f16_bits(65504.0), 0x7bff);
        assert_eq!(f16_bits(1e6), 0x7c00);
        assert_eq!(f16_bits(f32::NAN) & 0x7c00, 0x7c00);
        assert_eq!(f16_bits(6.0e-8), 0x0001); // smallest subnormal
                                              // 1/3 = 0x3555 in half precision
        assert_eq!(f16_bits(1.0 / 3.0), 0x3555);
        // every value a LUT holds in 0..1 round trips within half an ulp
        for i in 0..=1000 {
            let x = i as f32 / 1000.0;
            let h = f16_bits(x);
            let e = ((h >> 10) & 0x1f) as i32;
            let m = (h & 0x3ff) as f32;
            let back = if e == 0 {
                m * 2f32.powi(-24)
            } else {
                (1.0 + m / 1024.0) * 2f32.powi(e - 15)
            };
            assert!(
                (back - x).abs() <= x.max(1e-4) / 2048.0 + 1e-7,
                "{x} -> {back}"
            );
        }
    }
}
