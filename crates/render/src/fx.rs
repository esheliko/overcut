//! Effects and transitions on the GPU (EF-20, ADR 0022). An effect chain runs in the layer's own space: the layer's picture is drawn upright
//! (display rotation, crop and mirror applied, YCbCr decoded) at its on-screen size into an intermediate, each effect is one full-target pass
//! ping-ponging between two intermediates, and the result is placed like any layer (centre, scale, rotation, opacity). A transition draws the
//! outgoing (the layer below) and incoming layers into two output-sized targets and blends its pass into the accumulation.
//!
//! Every effect module has the same bind group layout (`app_fx::shader`): two uniform blocks (frame, params) at dynamic offsets into one buffer,
//! two textures and a sampler. All targets and bind groups persist across frames; a steady-state frame creates no GPU objects.

use crate::Compositor;
use app_fx::shader::{FrameBlock, FRAME_BYTES, PARAMS_BYTES, PARAMS_OFFSET};
use app_fx::{Effect, Kind, PARAM_FLOATS};
use std::num::NonZeroU64;

/// An effect or transition the compositor has compiled ([`Compositor::register_effect`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct FxHandle(pub(crate) u32);

/// One use of an effect on a layer (or of a transition into it): the packed parameters (`app_fx::Effect::pack_params`), the clip-local time in
/// seconds, and for a transition its progress 0..1.
#[derive(Clone, Copy, Debug)]
pub struct FxUse {
    pub fx: FxHandle,
    pub params: [f32; PARAM_FLOATS],
    pub time: f32,
    pub progress: f32,
}

impl FxUse {
    pub fn new(fx: FxHandle, params: [f32; PARAM_FLOATS]) -> Self {
        FxUse {
            fx,
            params,
            time: 0.0,
            progress: 0.0,
        }
    }
}

pub(crate) struct FxPipe {
    id: String,
    version: String,
    pub(crate) kind: Kind,
    /// The manifest's bleed (fraction of the picture height the effect may draw outside it).
    pub(crate) bleed: f32,
    pub(crate) pipe: wgpu::RenderPipeline,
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
        let pipe = self
            .device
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
                    entry_point: Some("oc_fs"),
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
            });
        self.fx_pipes.push(FxPipe {
            id: id.clone(),
            version: version.clone(),
            kind: e.kind(),
            bleed: e.manifest.bleed as f32,
            pipe,
        });
        FxHandle((self.fx_pipes.len() - 1) as u32)
    }

    /// Number of compiled effect pipelines (each [`Compositor::register_effect`] of a new id/version adds one).
    pub fn effect_count(&self) -> usize {
        self.fx_pipes.len()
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

    fn fx_texture(&self, label: &str, w: u32, h: u32) -> (wgpu::Texture, wgpu::TextureView) {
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

    fn fx_read_group(&self, a: &wgpu::TextureView, b: &wgpu::TextureView) -> wgpu::BindGroup {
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
        let read = [
            self.fx_read_group(&va, &self.dummy_view),
            self.fx_read_group(&vb, &self.dummy_view),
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
        let read = self.fx_read_group(&va, &vb);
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
