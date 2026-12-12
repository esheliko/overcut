//! `evaluate`: what is visible and audible at a time (M1-004, `docs/features/evaluate.md`). Pure; the only state is the caller's reusable output.
//!
//! Rules (ADR 0010): video is sampled at the *start of the sequence frame containing `t`*; a clip covers a time when
//! `start <= time < end` (out point exclusive); audio sample `j` is at `from_sample_index(j)` and a clip covers it by the same test.
//! Source time = `source_in + floor((time - start) * speed)`, exact integer maths in `i128`. Media frame/sample
//! selection from a source time is the decoder's (`Time::frame_index(media_fps)` = floor).

use app_model::{
    Background, BackgroundMode, BlendMode, ClipId, Fit, ImageFit, MediaId, MediaRef, Rational,
    Sequence, Time, TrackId, TrackKind, TransformValues, TICKS_PER_SECOND,
};
use serde::Serialize;

/// 2D placement in output pixels, directly usable as `app_render::Layer`'s `center`/`scale`/`rotation`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Transform {
    pub center: [f32; 2],
    pub scale: [f32; 2],
    pub rotation: f32,
}

/// One video layer; `FrameDescription::layers` is bottom-to-top.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct VideoLayer {
    pub track: TrackId,
    pub clip: ClipId,
    pub media: MediaId,
    /// Where in the media to read, in ticks (floor to the media's own frame grid).
    pub source_time: Time,
    pub transform: Transform,
    /// The clip's own placement evaluated at this frame (M2-003): position, scale, rotation, anchor, crop, flip, fit. The compositor
    /// (M2-024) turns it into a matrix using the media's size; `transform` above is the unmodified canvas-centre placement.
    pub props: TransformValues,
    /// 0..=1 (the clip's opacity at this frame).
    pub opacity: f32,
    /// How the layer combines with the ones below it (M4 T1-07). Not written when normal.
    #[serde(skip_serializing_if = "BlendMode::is_normal")]
    pub blend: BlendMode,
    /// The clip plays backwards / holds one picture (T2-04): a hint for the decode scheduler (read backwards in chunks, hold one frame).
    /// `source_time` is already the right picture. Not written when false.
    #[serde(skip_serializing_if = "is_false")]
    pub reverse: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub freeze: bool,
    /// The sequence's image background (T3-02), not a clip: always the bottom layer, `clip`/`track` carry the media id (no clip has it), `props`
    /// place the picture by `Background::image_fit` (cover or contain). When the background is blurred the compositor blurs it and does not draw
    /// it sharp. A host that cannot read the picture (missing media) skips it like any layer, and the compositor shows black. Not written when false.
    #[serde(skip_serializing_if = "is_false")]
    pub backdrop: bool,
    /// A text clip (M3 T1-03): `media` is `MediaId::NONE` and the picture is the clip's `text`, which the host reads from its copy of the
    /// project by `clip` (the description stays allocation-free) and draws with `app-text`. Not written when false.
    #[serde(skip_serializing_if = "is_false")]
    pub text: bool,
    /// A text clip's own time (M3 T1-06 karaoke, T2-01 animations): ticks since the clip's start and the clip's length, which `app-text`
    /// turns into the frame to draw. 0 for every other layer; not written when 0.
    #[serde(skip_serializing_if = "is_zero_time")]
    pub local: Time,
    #[serde(skip_serializing_if = "is_zero_time")]
    pub length: Time,
    /// An adjustment layer (M4 T2-03, `docs/features/nested.md`): no picture of its own (`media` is `MediaId::NONE`); its effects and masks run
    /// on everything drawn below it at its `depth`, and the result is placed over that with its opacity and blend. Always full canvas (its
    /// transform is not used). Only written when it has an enabled effect or mask (an adjustment layer without one is left out). Not written when false.
    #[serde(skip_serializing_if = "is_false")]
    pub adjust: bool,
    /// A nested clip's picture (M4 T2-03): the layers just before it with a greater `depth` are its sequence's, composited on their own (on a
    /// transparent canvas of the sequence's size); this layer places that picture like a clip (transform, effects, masks, opacity, blend).
    /// `media` is `MediaId::NONE`. Left out when nothing inside is visible. Not written when false.
    #[serde(skip_serializing_if = "is_false")]
    pub nest: bool,
    /// How many nested clips this layer is inside (0 = the sequence itself; at most `MAX_NEST_DEPTH`). Not written when 0.
    #[serde(skip_serializing_if = "is_zero_u8")]
    pub depth: u8,
}

fn is_zero_u8(v: &u8) -> bool {
    *v == 0
}

fn is_zero_time(t: &Time) -> bool {
    t.ticks() == 0
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// A stretch of voice that music tracks duck under (M3 T2-02, `docs/features/mixer.md`): samples `[start, end)` relative to the window start
/// (either may lie outside the window: a voice just before or after it still ramps the music inside it). Sorted, never overlapping.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct DuckSpan {
    pub start: i64,
    pub end: i64,
}

/// How far down (`0..=1` of the track's duck depth) music is at window sample `o`: 1 inside a voice span, a straight ramp from 0 over the
/// `attack` samples before it and back to 0 over the `release` samples after it, the largest over all spans. The TypeScript twin is
/// `duckDepth` in `packages/engine-client/src/audio-gain.ts`.
pub fn duck_depth(spans: &[DuckSpan], attack: u32, release: u32, o: i64) -> f32 {
    let mut d = 0.0f32;
    for s in spans {
        let v = if o < s.start {
            let before = s.start - o;
            if before >= i64::from(attack) {
                0.0
            } else {
                1.0 - before as f32 / attack as f32
            }
        } else if o < s.end {
            return 1.0;
        } else {
            let after = o - s.end + 1;
            if after >= i64::from(release) {
                0.0
            } else {
                1.0 - after as f32 / release as f32
            }
        };
        if v > d {
            d = v;
        }
    }
    d
}

fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}
fn is_one_f32(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

/// A clip's speed ramp as carried by an [`AudioSegment`]: up to 4 points inline, so the segment stays `Copy` and the audio window allocates
/// nothing. It serialises exactly like [`app_model::SpeedRamp`] (`{"points": [...]}`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SegmentRamp {
    len: u8,
    points: [app_model::RampPoint; app_model::MAX_RAMP_POINTS],
}

impl SegmentRamp {
    fn of(r: &app_model::SpeedRamp) -> Option<Self> {
        let n = r.points.len();
        if !(app_model::MIN_RAMP_POINTS..=app_model::MAX_RAMP_POINTS).contains(&n) {
            return None;
        }
        let mut points = [r.points[0]; app_model::MAX_RAMP_POINTS];
        points[..n].copy_from_slice(&r.points);
        Some(Self {
            len: n as u8,
            points,
        })
    }
    /// The ramp as the model type.
    pub fn to_ramp(&self) -> app_model::SpeedRamp {
        app_model::SpeedRamp {
            points: self.points[..usize::from(self.len)].to_vec(),
        }
    }
}

impl Serialize for SegmentRamp {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("SpeedRamp", 1)?;
        st.serialize_field("points", &self.points[..usize::from(self.len)])?;
        st.end()
    }
}

/// A run of one clip inside the audio window.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct AudioSegment {
    pub track: TrackId,
    pub clip: ClipId,
    pub media: MediaId,
    /// First sample of the segment, relative to the window start.
    pub out_start: u32,
    /// Samples in the segment (at the sequence sample rate).
    pub len: u32,
    /// Source time of the segment's first sample, in ticks.
    pub source_start: Time,
    /// Source seconds per timeline second (the mixer resamples by this and the media rate).
    pub speed: Rational,
    /// The clip's volume (linear, `0..=2`; `docs/features/clip-audio.md`) times its track's mixer gain (linear, `0..=~3.98`;
    /// `docs/features/mixer.md`). The fades come on top: see [`AudioSegment::gain_at`].
    pub gain: f32,
    /// Fade in and fade out of the whole clip, in samples at the sequence rate (already shortened so both fit in `clip_len`).
    pub fade_in: u32,
    pub fade_out: u32,
    /// Samples in the whole clip (not just this segment).
    pub clip_len: u32,
    /// The clip's first source tick and the source ticks it reads in all (`duration * speed`): what a pitch-keeping stretcher turns into
    /// the clip's whole timeline length (`docs/features/speed.md`).
    pub clip_source_in: Time,
    pub clip_source_len: Time,
    /// Samples from the clip's first sample to this segment's first sample (0 when the segment starts with the clip).
    pub clip_offset: u32,
    /// The clip's noise reduction (`0..=1`, M3 T1-08, `docs/features/clip-audio.md`): the mixers play the clip's whole source window
    /// cleaned by `app_audio::denoise` (like a stretched clip). Not written when 0.
    #[serde(skip_serializing_if = "is_zero_f32")]
    pub denoise: f32,
    /// A music track's duck (M3 T2-02): the linear gain at full depth (`10^(amount_db/20)`); 1 = the track does not duck (not written).
    /// The depth at each sample comes from the description's `duck` spans: see [`AudioSegment::gain_ducked`].
    #[serde(skip_serializing_if = "is_one_f32")]
    pub duck: f32,
    /// The duck's attack and release in samples at the sequence rate. Not written when 0.
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub duck_attack: u32,
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub duck_release: u32,
    /// The clip's own sound preset and its track's (M3 T2-03, `docs/features/clip-audio.md`): the mixers play the clip's whole source
    /// window run through `app_audio::fx` (clip preset first), after noise reduction and before the stretch. Not written when absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fx: Option<app_model::AudioFx>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track_fx: Option<app_model::AudioFx>,
    /// The clip's voice effect (M3 T3-04, `docs/features/clip-audio.md`): run after the presets and before the stretch
    /// (`app_audio::voice`). Not written when absent or at amount 0.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voice: Option<app_model::VoiceFx>,
    /// The clip's speed ramp (M5 CI-03, `docs/features/speed-ramps.md`) and the clip's timeline length in ticks: the mixers play the clip's
    /// source window stretched along the same time map as the picture (`app_audio::stretch::stretch_ramped`). Not written without a ramp.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ramp: Option<SegmentRamp>,
    #[serde(skip_serializing_if = "is_zero_time")]
    pub clip_duration: Time,
}

impl AudioSegment {
    /// The gain of output sample `i` of this segment: the clip's volume times a **linear** fade envelope (a straight ramp of the level, 0 to 1
    /// over `fade_in` samples from the clip's first sample, 1 to 0 over `fade_out` samples ending at its last). Preview and export both
    /// apply exactly this (the TypeScript twin is `segmentGain` in `packages/engine-client/src/audio-gain.ts`; both are tested on the same table).
    pub fn gain_at(&self, i: u32) -> f32 {
        let k = self.clip_offset.saturating_add(i);
        let mut e = 1.0f32;
        if k < self.fade_in {
            e = k as f32 / self.fade_in as f32;
        }
        let left = self.clip_len.saturating_sub(1).saturating_sub(k);
        if left < self.fade_out {
            e = e.min(left as f32 / self.fade_out as f32);
        }
        self.gain * e
    }

    /// `gain_at(i)` times the duck of a music track: `duck^depth` (linear in dB) with the depth of `duck_depth` at the segment's sample
    /// `i`. The one definition of a sample's level for both mixers (TypeScript twin: `segmentGain(seg, i, spans)`).
    pub fn gain_ducked(&self, i: u32, spans: &[DuckSpan]) -> f32 {
        let g = self.gain_at(i);
        if self.duck == 1.0 || spans.is_empty() {
            return g;
        }
        let d = duck_depth(
            spans,
            self.duck_attack,
            self.duck_release,
            i64::from(self.out_start) + i64::from(i),
        );
        if d <= 0.0 {
            g
        } else if d >= 1.0 {
            g * self.duck
        } else {
            g * self.duck.powf(d)
        }
    }
}

/// One effect of a layer evaluated at this frame (M4 T1-01): the catalogue id and its flat value list in UI units
/// (`app_fx::Effect::pack_params` clamps and fills it).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FxUse {
    pub effect: String,
    pub values: Vec<f64>,
    /// The LUT's library key (M4 T1-08), when the effect has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lut: Option<String>,
}

/// The transition into a layer at this frame: as [`FxUse`] plus the eased `progress` 0..1.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TransitionUse {
    pub effect: String,
    pub progress: f64,
    pub values: Vec<f64>,
}

/// What a layer carries besides its picture (M4 T1-01, `docs/features/effects.md`): the clip's enabled effects in order and its transition
/// while it runs. `layer` indexes `FrameDescription::layers`. Only layers that have either appear, so a plain frame allocates nothing.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LayerFx {
    pub layer: u32,
    /// Clip-local seconds, what a shader sees as `oc_frame.time`.
    pub time: f64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<FxUse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transition: Option<TransitionUse>,
}

/// Output of [`evaluate_into`]. Keep one and reuse it: the vectors are cleared, not reallocated.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct FrameDescription {
    /// The requested time.
    pub time: Time,
    /// Index of the sequence frame containing `time` (floor).
    pub frame: i64,
    /// Start of that frame: the time the video was sampled at.
    pub video_time: Time,
    /// First sample of the audio window (floor of `time`).
    pub sample: i64,
    /// Window length in samples.
    pub audio_samples: u32,
    /// Bottom to top. Empty = black.
    pub layers: Vec<VideoLayer>,
    /// Effects and transitions of the layers that have them (M4 T1-01); not written while empty.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fx: Vec<LayerFx>,
    /// Track order, then time. Samples not covered by any segment are silence.
    pub audio: Vec<AudioSegment>,
    /// Where the voice plays, for the music tracks' ducking (M3 T2-02). Only filled when the window holds a ducking segment; not written
    /// while empty.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub duck: Vec<DuckSpan>,
    /// The sequence's background (TL-19): what the compositor draws behind `layers`. Absent from the JSON while black (the default).
    #[serde(skip_serializing_if = "Background::is_default")]
    pub background: Background,
}

/// `source_in + floor(delta * speed)`; `None` on overflow.
fn source_at(source_in: Time, delta: i64, speed: Rational) -> Option<Time> {
    let n = i128::from(delta) * i128::from(speed.num);
    let d = i128::from(speed.den.max(1));
    let off = i64::try_from(n.div_euclid(d)).ok()?;
    source_in.checked_add(Time::from_ticks(off))
}

fn end_ticks(c: &app_model::Clip) -> i64 {
    c.start.ticks().saturating_add(c.duration.ticks())
}

/// First sample index whose time is `>= t` (ceil), for the exact coverage test.
fn ceil_sample(t: i64, rate: u32) -> i64 {
    let n = i128::from(t) * i128::from(rate);
    let d = i128::from(TICKS_PER_SECOND);
    i64::try_from(-((-n).div_euclid(d))).unwrap_or(i64::MAX)
}

/// A clip's fades in samples, shortened (in proportion) when together they are longer than the clip, which a trim after the fade was set can cause.
fn fade_samples(a: &app_model::ClipAudio, rate: u32, clip_len: u32) -> (u32, u32) {
    let conv = |t: Time| ceil_sample(t.ticks().max(0), rate).clamp(0, i64::from(u32::MAX)) as u64;
    let (fi, fo) = (conv(a.fade_in), conv(a.fade_out));
    let total = u64::from(clip_len);
    if fi + fo <= total {
        return (fi as u32, fo as u32);
    }
    let fi2 = fi * total / (fi + fo);
    (fi2 as u32, (total - fi2).min(fo) as u32)
}

/// Where the outgoing clip of a transition across a cut has no picture left at `vt` (past its end and past the end of its media, or before the
/// start of the media when it plays backwards): the edge frame to hold instead (M4 UX-1, `docs/features/effects.md`). `None` while real footage is
/// left, for a freeze frame or a still, and when the media's length is not known (the host then clamps to its last frame).
fn held_frame(c: &app_model::Clip, vt: Time, media: &[MediaRef]) -> Option<Time> {
    if c.is_freeze() {
        return None;
    }
    let src = c.source_at(vt.ticks() - c.start.ticks())?.ticks();
    let total = media.iter().find(|m| m.id == c.media)?.duration?.ticks();
    if c.reverse {
        (src < 0).then_some(Time::ZERO)
    } else {
        (src >= total).then(|| Time::from_ticks((total - 1).max(0)))
    }
}

/// The built-in effect that draws a rectangle / ellipse mask (`crates/fx/effects/mask-shape`) and the polygon one (`mask-polygon`). A clip's masks
/// follow its own effects in the layer's chain, so their coverage multiplies the alpha the effects produced (M4 T2-02).
pub const MASK_SHAPE_EFFECT: &str = "overcut.mask-shape";
pub const MASK_POLYGON_EFFECT: &str = "overcut.mask-polygon";

/// One mask at clip-relative `rel` as the effect that draws it. Flat values in the manifest's order (a point is two numbers):
/// shape: `[shape, x, y, width, height, rotation, feather, invert, opacity]`; polygon: `[x, y, width, height, rotation, feather, invert, opacity,
/// then the corners]`, padded to ten with the last corner (a repeated corner is a zero-length edge).
fn mask_use(m: &app_model::Mask, rel: Time) -> FxUse {
    let [x, y, w, h, rot, feather, opacity] = m.eval_into(rel);
    let invert = f64::from(u8::from(m.invert));
    let (effect, values) = match &m.shape {
        app_model::MaskShape::Polygon { points } => {
            let mut v = vec![x, y, w, h, rot, feather, invert, opacity];
            let last = points.last().copied().unwrap_or([0.0, 0.0]);
            for i in 0..app_model::MAX_POLYGON_POINTS {
                let p = points.get(i).copied().unwrap_or(last);
                v.extend_from_slice(&p);
            }
            (MASK_POLYGON_EFFECT, v)
        }
        shape => (
            MASK_SHAPE_EFFECT,
            vec![
                f64::from(shape.code()),
                x,
                y,
                w,
                h,
                rot,
                feather,
                invert,
                opacity,
            ],
        ),
    };
    FxUse {
        effect: effect.to_owned(),
        values,
        lut: None,
    }
}

/// Pushes the layer of `c` at `vt` (and its `fx` entry when it has enabled effects or, as the incoming clip, a running transition).
/// `vt` may lie past `c`'s end: that is the outgoing clip of a transition across a cut, read into its handle; `held` is the edge frame it shows
/// once the handle runs out ([`held_frame`]).
#[allow(clippy::too_many_arguments)]
fn push_clip_layer(
    out: &mut FrameDescription,
    track: TrackId,
    c: &app_model::Clip,
    vt: Time,
    transform: Transform,
    incoming: bool,
    held: Option<Time>,
    depth: u8,
) {
    let Some(source_time) = held.or_else(|| c.source_at(vt.ticks() - c.start.ticks())) else {
        return;
    };
    let rel = Time::from_ticks(vt.ticks() - c.start.ticks());
    let props = c.transform.at(rel);
    let progress = if incoming && !c.adjustment {
        c.transition.as_ref().and_then(|tr| tr.progress_at(rel))
    } else {
        None
    };
    let has_fx = c.effects.iter().any(|e| e.enabled) || c.masks.iter().any(|m| m.enabled);
    if c.adjustment && !has_fx {
        return; // nothing to apply: an adjustment layer without effects changes no pixel
    }
    if progress.is_some() || has_fx {
        out.fx.push(LayerFx {
            layer: out.layers.len() as u32,
            time: rel.ticks() as f64 / TICKS_PER_SECOND as f64,
            effects: c
                .effects
                .iter()
                .filter(|e| e.enabled)
                .map(|e| {
                    let mut values = Vec::new();
                    e.eval_into(rel, &mut values);
                    FxUse {
                        effect: e.effect.clone(),
                        values,
                        lut: e.lut.as_ref().map(|l| l.key.clone()),
                    }
                })
                .chain(
                    c.masks
                        .iter()
                        .filter(|m| m.enabled)
                        .map(|m| mask_use(m, rel)),
                )
                .collect(),
            transition: c.transition.as_ref().zip(progress).map(|(tr, progress)| {
                let mut values = Vec::new();
                values.extend(tr.values.iter().map(|v| v.eval(rel)));
                TransitionUse {
                    effect: tr.effect.clone(),
                    progress,
                    values,
                }
            }),
        });
    }
    out.layers.push(VideoLayer {
        track,
        clip: c.id,
        media: c.media,
        source_time,
        transform,
        props: if c.adjustment {
            // full canvas whatever the clip's transform says; only its opacity counts
            TransformValues {
                opacity: props.opacity,
                ..TransformValues::default()
            }
        } else {
            props
        },
        opacity: props.opacity,
        blend: c.blend,
        reverse: c.reverse && held.is_none(),
        freeze: c.is_freeze() || held.is_some(),
        backdrop: false,
        text: c.text.is_some(),
        local: if c.text.is_some() { rel } else { Time::ZERO },
        length: if c.text.is_some() {
            Time::from_ticks(end_ticks(c) - c.start.ticks())
        } else {
            Time::ZERO
        },
        adjust: c.adjustment,
        nest: c.nested.is_some(),
        depth,
    });
}

/// The project's sequences (for nested clips) and media (for the held edge frame of a cut transition) that evaluation reads.
#[derive(Clone, Copy)]
struct Lib<'a> {
    seqs: &'a [Sequence],
    media: &'a [MediaRef],
}

/// First tick after the last picture clip of `seq` (0 when it has none).
fn picture_end(seq: &Sequence) -> i64 {
    seq.tracks
        .iter()
        .filter(|t| t.kind != TrackKind::Audio)
        .filter_map(|t| t.clips.last().map(end_ticks))
        .max()
        .unwrap_or(0)
}

/// Pushes what `c` shows at `vt`: its own layer, or for a nested clip its sequence's layers (one level deeper) followed by the layer that places
/// them. A nested clip deeper than `MAX_NEST_DEPTH`, naming a missing sequence, or with nothing visible inside, adds nothing. As the outgoing
/// clip of a cut transition (`incoming` false) past its end it holds its edge frame: the media's ([`held_frame`]) or the nested sequence's last.
#[allow(clippy::too_many_arguments)]
fn push_item(
    lib: Lib,
    out: &mut FrameDescription,
    track: TrackId,
    c: &app_model::Clip,
    vt: Time,
    transform: Transform,
    incoming: bool,
    depth: u8,
) {
    if let Some(id) = c.nested {
        if usize::from(depth) >= app_model::MAX_NEST_DEPTH {
            return;
        }
        let Some(inner) = lib.seqs.iter().find(|s| s.id == id) else {
            return;
        };
        let Some(mut it) = c.source_at(vt.ticks() - c.start.ticks()) else {
            return;
        };
        if !incoming {
            it = Time::from_ticks(it.ticks().min(picture_end(inner) - 1).max(0));
        }
        // the inner sequence is sampled at the start of its own frame that contains the mapped time
        let ivt = it
            .frame_index(inner.frame_rate)
            .and_then(|f| Time::from_frame_index(f, inner.frame_rate))
            .unwrap_or(it);
        let first = out.layers.len();
        push_pictures(lib, inner, ivt, transform, depth + 1, out);
        if out.layers.len() == first {
            return;
        }
    }
    let held = if incoming || c.is_synthetic() {
        None
    } else {
        held_frame(c, vt, lib.media)
    };
    push_clip_layer(out, track, c, vt, transform, incoming, held, depth);
}

/// The picture layers of `seq` at video time `vt`, bottom to top, `depth` nested clips down.
fn push_pictures(
    lib: Lib,
    seq: &Sequence,
    vt: Time,
    transform: Transform,
    depth: u8,
    out: &mut FrameDescription,
) {
    // Pictures and titles share one solo: soloing a text track shows only the soloed visual tracks.
    let solo = seq.has_solo(TrackKind::Video) || seq.has_solo(TrackKind::Text);
    for track in seq
        .tracks
        .iter()
        .filter(|tr| tr.kind != TrackKind::Audio && tr.is_live(solo))
    {
        // Clips are sorted and non-overlapping: the only candidate is the last one starting at or before `vt`.
        let i = track.clips.partition_point(|c| c.start <= vt);
        let Some(c) = i.checked_sub(1).map(|i| &track.clips[i]) else {
            continue;
        };
        if vt.ticks() >= end_ticks(c) {
            continue;
        }
        // A transition across a cut (M4): the clip before this one on the same track, touching it, is drawn under it past its own end
        // (into its handle) while the transition runs, so the renderer has an outgoing picture.
        let rel = Time::from_ticks(vt.ticks() - c.start.ticks());
        if let Some(prev) = i.checked_sub(2).map(|j| &track.clips[j]) {
            let running = c
                .transition
                .as_ref()
                .is_some_and(|tr| tr.progress_at(rel).is_some());
            if running
                && prev.text.is_none()
                && c.text.is_none()
                && !prev.adjustment
                && !c.adjustment
                && prev.end() == Some(c.start)
            {
                push_item(lib, out, track.id, prev, vt, transform, false, depth);
            }
        }
        push_item(lib, out, track.id, c, vt, transform, true, depth);
    }
}

/// Where a nested clip's sound goes in the window: outer samples `[s0, s1)` (`s0` is the window's first), its sequence read from the matching
/// samples on, `gain` and `depth` carried down. Nested sound does not duck and is not voice for ducking (`docs/features/nested.md`).
struct AudioWindow {
    rate: u32,
    /// First sample of the window in this sequence's own time.
    s0: i64,
    s1: i64,
    /// Where `s0` lands in the output window.
    out_off: u32,
    gain: f32,
    depth: u8,
}

/// The audio segments of `seq`'s audio tracks in `w`, then those of its nested clips (on its video tracks), recursively.
fn push_audio(all: &[Sequence], seq: &Sequence, w: &AudioWindow, out: &mut FrameDescription) {
    let rate = w.rate;
    let (s0, s1) = (w.s0, w.s1);
    let audio_solo = seq.has_solo(TrackKind::Audio);
    for track in seq
        .tracks
        .iter()
        .filter(|tr| tr.kind == TrackKind::Audio && tr.is_live(audio_solo))
    {
        // The mixer fader (`docs/features/mixer.md`) scales every clip of the track; at "-inf" the track yields nothing.
        let track_gain = app_model::track_gain_linear(track.gain_db) * w.gain;
        if track_gain <= 0.0 {
            continue;
        }
        // A music track ducks under the voice (`docs/features/mixer.md`): its depth and ramps go on each of its segments.
        let (duck, duck_attack, duck_release) = match track.duck {
            Some(d) if w.depth == 0 => (
                10f32.powf(d.amount_db / 20.0),
                ceil_sample(d.attack.ticks().max(0), rate).clamp(0, i64::from(u32::MAX)) as u32,
                ceil_sample(d.release.ticks().max(0), rate).clamp(0, i64::from(u32::MAX)) as u32,
            ),
            _ => (1.0, 0, 0),
        };
        // First clip that can still cover sample `s0`: its end sample is beyond `s0`.
        let first = track
            .clips
            .partition_point(|c| ceil_sample(end_ticks(c), rate) <= s0);
        for c in &track.clips[first..] {
            let a = ceil_sample(c.start.ticks(), rate).max(s0);
            if a >= s1 {
                break;
            }
            let b = ceil_sample(end_ticks(c), rate).min(s1);
            if a >= b {
                continue;
            }
            if !is_audible(c) {
                continue;
            }
            let at = Time::from_sample_index(a, rate).unwrap_or(c.start);
            let delta = (at.ticks() - c.start.ticks()).max(0);
            let Some(source_start) = source_at(c.source_in, delta, c.speed) else {
                continue;
            };
            let first = ceil_sample(c.start.ticks(), rate);
            let clip_len = (ceil_sample(end_ticks(c), rate) - first).max(0) as u32;
            let (fade_in, fade_out) = fade_samples(&c.audio, rate, clip_len);
            out.audio.push(AudioSegment {
                track: track.id,
                clip: c.id,
                media: c.media,
                out_start: w.out_off + (a - s0) as u32,
                len: (b - a) as u32,
                source_start,
                speed: c.speed,
                gain: c.audio.volume * track_gain,
                fade_in,
                fade_out,
                clip_len,
                clip_source_in: c.source_in,
                clip_source_len: Time::from_ticks(
                    (i128::from(c.duration.ticks()) * i128::from(c.speed.num)
                        / i128::from(c.speed.den.max(1))) as i64,
                ),
                clip_offset: (a - ceil_sample(c.start.ticks(), rate)).max(0) as u32,
                denoise: c.audio.denoise,
                fx: c.audio.fx.filter(|f| f.amount > 0.0),
                track_fx: track.fx.filter(|f| f.amount > 0.0),
                voice: c.audio.voice.filter(|v| v.amount > 0.0),
                duck,
                duck_attack,
                duck_release,
                ramp: c.ramp.as_ref().and_then(|r| SegmentRamp::of(r)),
                clip_duration: if c.ramp.is_some() {
                    c.duration
                } else {
                    Time::ZERO
                },
            });
        }
    }
    if usize::from(w.depth) >= app_model::MAX_NEST_DEPTH {
        return;
    }
    // Nested clips on the (visible) picture tracks bring their sequence's sound: muting or hiding the track silences them.
    let solo = seq.has_solo(TrackKind::Video) || seq.has_solo(TrackKind::Text);
    for track in seq
        .tracks
        .iter()
        .filter(|tr| tr.kind == TrackKind::Video && tr.is_live(solo))
    {
        let first = track
            .clips
            .partition_point(|c| ceil_sample(end_ticks(c), rate) <= s0);
        for c in &track.clips[first..] {
            let a = ceil_sample(c.start.ticks(), rate).max(s0);
            if a >= s1 {
                break;
            }
            let b = ceil_sample(end_ticks(c), rate).min(s1);
            let Some(inner) = c.nested.and_then(|id| all.iter().find(|s| s.id == id)) else {
                continue;
            };
            if a >= b || c.audio.volume <= 0.0 {
                continue;
            }
            // outer sample `a` -> the inner sequence's sample at the same picture time (speed 1, forward)
            let at = Time::from_sample_index(a, rate).unwrap_or(c.start);
            let Some(it) = source_at(c.source_in, (at.ticks() - c.start.ticks()).max(0), c.speed)
            else {
                continue;
            };
            let Some(ia) = it.sample_index(rate) else {
                continue;
            };
            let inner_w = AudioWindow {
                rate,
                s0: ia,
                s1: ia + (b - a),
                out_off: w.out_off + (a - s0) as u32,
                gain: w.gain * c.audio.volume,
                depth: w.depth + 1,
            };
            push_audio(all, inner, &inner_w, out);
        }
    }
}

/// Evaluates `seq` at `t` and, when `audio_samples > 0`, the audio window `[t, t + audio_samples)` (in sequence samples).
/// Clears and refills `out`; allocates only if `out` has to grow. Tracks that are muted, hidden, or silenced by another track's solo (same kind) are skipped. Never fails: odd input gives an empty description.
/// Without the project's other sequences nested clips draw nothing, and without its media list the outgoing clip of a cut transition is read
/// past its media's end as is: [`evaluate_nested_into`] has both.
pub fn evaluate_into(seq: &Sequence, t: Time, audio_samples: u32, out: &mut FrameDescription) {
    evaluate_nested_into(&[], &[], seq, t, audio_samples, out);
}

/// [`evaluate_into`] with the project's media (their lengths): the outgoing clip of a transition across a cut holds its edge frame where its media
/// runs out (M4 UX-1), so a transition between two whole clips works.
pub fn evaluate_media_into(
    seq: &Sequence,
    media: &[MediaRef],
    t: Time,
    audio_samples: u32,
    out: &mut FrameDescription,
) {
    evaluate_nested_into(&[], media, seq, t, audio_samples, out);
}

/// [`evaluate_media_into`] where nested clips (M4 T2-03) read their sequence from `all` (the project's sequences): its pictures one `depth` down
/// before the nested clip's own layer, its sound mixed in at the nested clip's volume.
pub fn evaluate_nested_into(
    all: &[Sequence],
    media: &[MediaRef],
    seq: &Sequence,
    t: Time,
    audio_samples: u32,
    out: &mut FrameDescription,
) {
    out.layers.clear();
    out.fx.clear();
    out.audio.clear();
    out.duck.clear();
    out.background = seq.background;
    out.time = t;
    out.audio_samples = audio_samples;
    let fps = seq.frame_rate;
    let Some(frame) = t.frame_index(fps) else {
        out.frame = 0;
        out.video_time = t;
        out.sample = 0;
        return;
    };
    let vt = Time::from_frame_index(frame, fps).unwrap_or(t);
    out.frame = frame;
    out.video_time = vt;
    out.sample = t.sample_index(seq.sample_rate).unwrap_or(0);

    let transform = Transform {
        center: [
            seq.resolution.width as f32 / 2.0,
            seq.resolution.height as f32 / 2.0,
        ],
        scale: [1.0, 1.0],
        rotation: 0.0,
    };
    if let (BackgroundMode::Image, Some(media)) = (seq.background.mode, seq.background.image) {
        let props = TransformValues {
            fit: match seq.background.image_fit {
                ImageFit::Fit => Fit::Contain,
                ImageFit::Fill | ImageFit::Blur => Fit::Cover,
            },
            ..TransformValues::default()
        };
        out.layers.push(VideoLayer {
            track: TrackId(media.0),
            clip: ClipId(media.0),
            media,
            source_time: Time::ZERO,
            transform,
            props,
            opacity: 1.0,
            blend: BlendMode::Normal,
            reverse: false,
            freeze: false,
            backdrop: true,
            text: false,
            local: Time::ZERO,
            length: Time::ZERO,
            adjust: false,
            nest: false,
            depth: 0,
        });
    }
    push_pictures(Lib { seqs: all, media }, seq, vt, transform, 0, out);
    if audio_samples == 0 {
        return;
    }
    let s0 = out.sample;
    let s1 = s0.saturating_add(i64::from(audio_samples));
    let w = AudioWindow {
        rate: seq.sample_rate,
        s0,
        s1,
        out_off: 0,
        gain: 1.0,
        depth: 0,
    };
    push_audio(all, seq, &w, out);
    if out.audio.iter().any(|a| a.duck != 1.0) {
        voice_spans(seq, seq.has_solo(TrackKind::Audio), s0, s1, out);
    }
}

/// Muted, reversed and frozen clips are silent (`docs/features/speed.md`); a ramped clip keeps its sound (`docs/features/speed-ramps.md`).
fn is_audible(c: &app_model::Clip) -> bool {
    c.audio.volume > 0.0 && !c.reverse && !c.is_freeze()
}

/// Fills `out.duck` with the voice near the window `[s0, s1)`: every audible clip on a heard audio track that is not music, as far as the
/// longest attack / release of the window's music reaches. Sorted and merged where they overlap or touch (the largest of the ramps over
/// touching spans is the ramp of their union, so merging changes no value). Allocation-free once `out.duck` has grown.
fn voice_spans(seq: &Sequence, audio_solo: bool, s0: i64, s1: i64, out: &mut FrameDescription) {
    let rate = seq.sample_rate;
    let (attack, release) = out.audio.iter().fold((0u32, 0u32), |(a, r), s| {
        (a.max(s.duck_attack), r.max(s.duck_release))
    });
    let (lo, hi) = (
        s0.saturating_sub(i64::from(release)),
        s1.saturating_add(i64::from(attack)),
    );
    for track in seq.tracks.iter().filter(|t| {
        t.kind == TrackKind::Audio
            && t.duck.is_none()
            && t.is_live(audio_solo)
            && app_model::track_gain_linear(t.gain_db) > 0.0
    }) {
        let first = track
            .clips
            .partition_point(|c| ceil_sample(end_ticks(c), rate) <= lo);
        for c in &track.clips[first..] {
            let a = ceil_sample(c.start.ticks(), rate);
            if a >= hi {
                break;
            }
            let b = ceil_sample(end_ticks(c), rate);
            if a < b && is_audible(c) {
                out.duck.push(DuckSpan {
                    start: a - s0,
                    end: b - s0,
                });
            }
        }
    }
    out.duck.sort_unstable_by_key(|s| s.start);
    let mut w = 0usize;
    for r in 0..out.duck.len() {
        let s = out.duck[r];
        if w > 0 && s.start <= out.duck[w - 1].end {
            let prev = &mut out.duck[w - 1];
            prev.end = prev.end.max(s.end);
        } else {
            out.duck[w] = s;
            w += 1;
        }
    }
    out.duck.truncate(w);
}

/// Convenience wrapper that allocates a fresh description (tests, one-off calls). Hot paths use [`evaluate_into`].
pub fn evaluate(seq: &Sequence, t: Time, audio_samples: u32) -> FrameDescription {
    let mut out = FrameDescription::default();
    evaluate_into(seq, t, audio_samples, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use app_model::{Clip, Id, MediaKind, MediaRef, Project, Resolution, SeqIds};

    const SEC: i64 = TICKS_PER_SECOND;

    fn clip(n: u128, start: i64, source_in: i64, dur: i64, speed: Rational) -> Clip {
        Clip {
            id: ClipId(Id::from_u128(1000 + n)),
            media: MediaId(Id::from_u128(7)),
            start: Time::from_ticks(start),
            source_in: Time::from_ticks(source_in),
            duration: Time::from_ticks(dur),
            speed,
            link: None,
            group: None,
            reverse: false,
            transform: Default::default(),
            audio: Default::default(),
            text: None,
            effects: Vec::new(),
            transition: None,
            blend: Default::default(),
            masks: Vec::new(),
            adjustment: false,
            nested: None,
            ramp: None,
        }
    }

    /// One video track and one audio track, each holding `clips`.
    fn seq(fps: Rational, clips: &[Clip]) -> Sequence {
        let mut p = Project::new(
            &mut SeqIds::default(),
            "t",
            fps,
            Resolution {
                width: 1920,
                height: 1080,
            },
        );
        p.media.push(MediaRef {
            id: MediaId(Id::from_u128(7)),
            kind: MediaKind::Video,
            name: "m".into(),
            uri: "m".into(),
            hash: None,
            duration: None,
            tags: vec![],
        });
        p.sequences[0].tracks[0].clips = clips.to_vec();
        // Ids are unique per document, so the audio track gets its own ids (video clip n pairs with audio clip n + 100000).
        p.sequences[0].tracks[1].clips = clips
            .iter()
            .map(|c| Clip {
                id: ClipId(Id::from_u128(c.id.0.as_u128() + 100_000)),
                ..c.clone()
            })
            .collect();
        p.validate().unwrap();
        p.sequences.remove(0)
    }

    /// The id the audio track's copy of a clip gets in `seq`.
    fn aid(c: &Clip) -> ClipId {
        ClipId(Id::from_u128(c.id.0.as_u128() + 100_000))
    }

    fn one() -> Rational {
        Rational { num: 1, den: 1 }
    }

    fn fd(fps: i64) -> i64 {
        SEC / fps
    }

    #[test]
    fn gaps_are_black_and_silent_and_defaults_fill_the_render_layer() {
        let s = seq(Rational::FPS_30, &[clip(1, SEC, 5 * SEC, SEC, one())]);
        let before = evaluate(&s, Time::from_ticks(SEC - 1), 1);
        assert!(before.layers.is_empty() && before.audio.is_empty());
        let inside = evaluate(&s, Time::from_ticks(SEC), 0);
        assert_eq!(inside.layers.len(), 1);
        let l = inside.layers[0];
        assert_eq!(l.source_time, Time::from_ticks(5 * SEC));
        assert_eq!(
            (
                l.transform.center,
                l.transform.scale,
                l.transform.rotation,
                l.opacity
            ),
            ([960.0, 540.0], [1.0, 1.0], 0.0, 1.0)
        );
        assert!(evaluate(&s, Time::from_ticks(-5), 10).layers.is_empty());
        assert!(evaluate(
            &Sequence {
                tracks: vec![],
                ..s
            },
            Time::ZERO,
            10
        )
        .layers
        .is_empty());
    }

    #[test]
    fn out_point_is_exclusive_and_touching_clips_hand_over_exactly() {
        let a = clip(1, 0, 0, SEC, one());
        let b = clip(2, SEC, 10 * SEC, SEC, one());
        let s = seq(Rational::FPS_30, &[a.clone(), b.clone()]);
        let last_of_a = evaluate(&s, Time::from_ticks(SEC - fd(30)), 0);
        assert_eq!(last_of_a.layers[0].clip, a.id);
        assert_eq!(
            last_of_a.layers[0].source_time,
            Time::from_ticks(SEC - fd(30))
        );
        let first_of_b = evaluate(&s, Time::from_ticks(SEC), 0);
        assert_eq!(
            (first_of_b.layers[0].clip, first_of_b.layers[0].source_time),
            (b.id, Time::from_ticks(10 * SEC))
        );
        // End of sequence: the end tick itself shows nothing.
        let end = evaluate(&s, Time::from_ticks(2 * SEC), 100);
        assert!(end.layers.is_empty() && end.audio.is_empty());
        let last = evaluate(&s, Time::from_ticks(2 * SEC - 1), 0);
        assert_eq!(last.layers[0].clip, b.id);
        // Audio: a 48000-sample window straddling the cut splits at exactly sample 48000.
        let w = evaluate(&s, Time::from_ticks(SEC - SEC / 100), 960);
        assert_eq!(w.sample, 47_520);
        assert_eq!(w.audio.len(), 2);
        assert_eq!(
            (
                w.audio[0].clip == aid(&a),
                w.audio[0].out_start,
                w.audio[0].len
            ),
            (true, 0, 480)
        );
        assert_eq!(
            (
                w.audio[1].clip == aid(&b),
                w.audio[1].out_start,
                w.audio[1].len
            ),
            (true, 480, 480)
        );
        assert_eq!(w.audio[0].source_start, Time::from_ticks(SEC - SEC / 100));
        assert_eq!(w.audio[1].source_start, Time::from_ticks(10 * SEC));
    }

    #[test]
    fn video_samples_the_frame_start_so_a_mid_frame_clip_appears_on_the_next_frame() {
        // Clip starts 1/3 into frame 3 of a 30 fps sequence.
        let start = 3 * fd(30) + fd(30) / 3;
        let s = seq(Rational::FPS_30, &[clip(1, start, 100, 2 * SEC, one())]);
        let f3 = evaluate(&s, Time::from_ticks(3 * fd(30) + fd(30) - 1), 0);
        assert_eq!((f3.frame, f3.video_time), (3, Time::from_ticks(3 * fd(30))));
        assert!(f3.layers.is_empty());
        let f4 = evaluate(&s, Time::from_ticks(4 * fd(30)), 0);
        assert_eq!(
            f4.layers[0].source_time,
            Time::from_ticks(100 + fd(30) - fd(30) / 3)
        );
        // Any t inside a frame yields the same description of video.
        let a = evaluate(&s, Time::from_ticks(10 * fd(30)), 0);
        let b = evaluate(&s, Time::from_ticks(11 * fd(30) - 1), 0);
        assert_eq!(a.layers, b.layers);
    }

    #[test]
    fn audio_clip_starting_mid_sample_begins_at_the_next_sample() {
        // 48 kHz: one sample = 14700 ticks. Start 1 tick after sample 10.
        let start = 10 * 14_700 + 1;
        let s = seq(Rational::FPS_30, &[clip(1, start, 0, SEC, one())]);
        let w = evaluate(&s, Time::ZERO, 20);
        assert_eq!(w.audio.len(), 1);
        assert_eq!((w.audio[0].out_start, w.audio[0].len), (11, 9));
        assert_eq!(
            w.audio[0].source_start,
            Time::from_ticks(11 * 14_700 - start)
        );
    }

    fn faded(volume: f32, fade_in_ticks: i64, fade_out_ticks: i64) -> Sequence {
        let mut c = clip(1, 0, 0, SEC, one()); // one second = 48000 samples
        c.audio = app_model::ClipAudio {
            volume,
            fade_in: Time::from_ticks(fade_in_ticks),
            fade_out: Time::from_ticks(fade_out_ticks),
            ..Default::default()
        };
        seq(Rational::FPS_30, &[c])
    }

    // ---- Ducking (M3 T2-02, `docs/features/mixer.md`) ----

    /// Voice on A1 at 1.0-2.0 s and 3.0-3.5 s; music on a new track A2 over 0-5 s marked to duck by the default (-12 dB, 0.15 s / 0.4 s).
    fn ducked() -> (Sequence, ClipId) {
        let voice = [
            clip(1, SEC, 0, SEC, one()),
            clip(2, 3 * SEC, 0, SEC / 2, one()),
        ];
        let mut s = seq(Rational::FPS_30, &voice);
        s.tracks[0].clips.clear(); // no pictures needed
        let music = clip(50, 0, 0, 5 * SEC, one());
        let id = music.id;
        s.tracks.push(app_model::Track {
            id: TrackId(Id::from_u128(9_000)),
            name: "A2".into(),
            duck: Some(app_model::TrackDuck::default()),
            clips: vec![music],
            ..s.tracks[1].clone()
        });
        (s, id)
    }

    /// The music's gain at timeline sample `n`, evaluated through windows of `win` samples.
    fn music_gain(s: &Sequence, id: ClipId, n: i64, win: u32) -> f32 {
        let start = n - n % i64::from(win);
        let w = evaluate(s, Time::from_sample_index(start, 48_000).unwrap(), win);
        let seg = w.audio.iter().find(|a| a.clip == id).unwrap();
        seg.gain_ducked((n - start) as u32 - seg.out_start, &w.duck)
    }

    #[test]
    fn music_ducks_by_the_set_amount_under_the_voice_with_linear_db_ramps() {
        let (s, id) = ducked();
        let db = |g: f32| 20.0 * g.log10();
        let at = |n: i64| db(music_gain(&s, id, n, 9_600));
        let near = |a: f32, b: f32| (a - b).abs() < 0.01;
        // attack 0.15 s = 7200 samples before the voice at 48000; release 0.4 s = 19200 after it ends at 96000
        assert!(near(at(0), 0.0));
        assert!(near(at(40_799), 0.0), "the fall starts 0.15 s early");
        assert!(
            near(at(44_400), -6.0),
            "halfway down the attack = half the dB"
        );
        assert!(near(at(48_000), -12.0), "fully down when the voice starts");
        assert!(near(at(72_000), -12.0));
        assert!(near(at(95_999), -12.0));
        assert!(near(at(96_000 + 9_599), -6.0), "halfway up the release");
        assert!(
            near(at(96_000 + 19_199), 0.0),
            "back up 0.4 s after the voice"
        );
        assert!(
            near(at(125_000), 0.0),
            "the gap between the voices is at full level"
        );
        assert!(
            near(at(144_000 - 3_600), -6.0),
            "the second voice ramps the same"
        );
        assert!(near(at(150_000), -12.0));
        assert!(near(at(239_999), 0.0));
        // the voice itself never ducks
        let w = evaluate(&s, Time::from_sample_index(48_000, 48_000).unwrap(), 4_800);
        let voice = w.audio.iter().find(|a| a.duck == 1.0).unwrap();
        assert_eq!(voice.gain_ducked(100, &w.duck), 1.0);
    }

    #[test]
    fn the_duck_is_the_same_however_the_audio_is_cut_into_windows() {
        let (s, id) = ducked();
        for n in (0..240_000).step_by(997) {
            let a = music_gain(&s, id, n, 9_600);
            let b = music_gain(&s, id, n, 1_024);
            let c = music_gain(&s, id, n, 48_000);
            assert!(
                (a - b).abs() < 1e-6 && (a - c).abs() < 1e-6,
                "sample {n}: {a} {b} {c}"
            );
        }
    }

    #[test]
    fn only_heard_voice_ducks_and_a_plain_project_writes_no_spans() {
        let (mut s, id) = ducked();
        let full = 10f32.powf(-12.0 / 20.0);
        assert!((music_gain(&s, id, 72_000, 4_800) - full).abs() < 1e-6);
        // the voice track muted: no duck
        s.tracks[1].muted = true;
        assert_eq!(music_gain(&s, id, 72_000, 4_800), 1.0);
        s.tracks[1].muted = false;
        // the voice track at -inf or the voice clip at 0 %: no duck there
        s.tracks[1].gain_db = app_model::MIN_TRACK_GAIN_DB;
        assert_eq!(music_gain(&s, id, 72_000, 4_800), 1.0);
        s.tracks[1].gain_db = 0.0;
        s.tracks[1].clips[0].audio.volume = 0.0;
        assert_eq!(music_gain(&s, id, 72_000, 4_800), 1.0);
        assert!((music_gain(&s, id, 150_000, 4_800) - full).abs() < 1e-6);
        // no music track: nothing to duck, no spans in the description
        let w = evaluate(&ducked().0, Time::ZERO, 4_800);
        assert!(
            w.duck.is_empty(),
            "the voice is too far ahead to reach this window"
        );
        let w = evaluate(
            &ducked().0,
            Time::from_sample_index(38_400, 48_000).unwrap(),
            4_800,
        );
        assert_eq!(
            w.duck,
            vec![DuckSpan {
                start: 9_600,
                end: 57_600
            }]
        );
        let mut plain = ducked().0;
        plain.tracks[2].duck = None;
        let w = evaluate(
            &plain,
            Time::from_sample_index(48_000, 48_000).unwrap(),
            4_800,
        );
        assert!(w.duck.is_empty() && w.audio.iter().all(|a| a.duck == 1.0));
        assert!(!serde_json::to_string(&w).unwrap().contains("duck"));
    }

    #[test]
    fn overlapping_voices_merge_and_a_deeper_duck_goes_deeper() {
        let (mut s, id) = ducked();
        // a second voice track overlapping the first voice and bridging the gap to the second
        let mut extra = s.tracks[1].clone();
        extra.id = TrackId(Id::from_u128(9_001));
        extra.clips = vec![Clip {
            id: ClipId(Id::from_u128(77_777)),
            ..clip(3, SEC + SEC / 2, 0, 2 * SEC, one())
        }];
        s.tracks.push(extra);
        let w = evaluate(&s, Time::ZERO, 240_000);
        assert_eq!(
            w.duck,
            vec![DuckSpan {
                start: 48_000,
                end: 168_000
            }]
        );
        s.tracks[2].duck = Some(app_model::TrackDuck {
            amount_db: -24.0,
            ..Default::default()
        });
        let g = music_gain(&s, id, 130_000, 4_800);
        assert!((20.0 * g.log10() + 24.0).abs() < 0.01);
    }

    #[test]
    fn a_clip_carries_its_own_and_its_tracks_preset() {
        use app_model::{AudioFx, AudioPreset};
        let fx = |preset, amount| AudioFx { preset, amount };
        let mut c = clip(1, 0, 0, SEC, one());
        c.audio.fx = Some(fx(AudioPreset::RemoveHum, 0.5));
        let mut s = seq(Rational::FPS_30, &[c]);
        for t in s.tracks.iter_mut().filter(|t| t.kind == TrackKind::Audio) {
            t.fx = Some(fx(AudioPreset::Podcast, 1.0));
        }
        let w = evaluate(&s, Time::ZERO, 100);
        let seg = w.audio[0];
        assert_eq!(seg.fx, Some(fx(AudioPreset::RemoveHum, 0.5)));
        assert_eq!(seg.track_fx, Some(fx(AudioPreset::Podcast, 1.0)));
        let json = serde_json::to_string(&seg).unwrap();
        assert!(json.contains(r#""fx":{"preset":"remove_hum","amount":0.5}"#));
        assert!(json.contains(r#""track_fx":{"preset":"podcast","amount":1.0}"#));
        // Amount 0 is the plain sound: nothing to process, nothing written.
        for t in s.tracks.iter_mut().filter(|t| t.kind == TrackKind::Audio) {
            t.fx = Some(fx(AudioPreset::Gate, 0.0));
            for c in &mut t.clips {
                c.audio.fx = None;
            }
        }
        let w = evaluate(&s, Time::ZERO, 100);
        assert!(w.audio[0].fx.is_none() && w.audio[0].track_fx.is_none());
        assert!(w.audio[0].voice.is_none());
        assert!(!serde_json::to_string(&w).unwrap().contains("fx"));
    }

    #[test]
    fn a_voice_effect_is_carried_and_amount_zero_is_left_out() {
        use app_model::{VoiceEffect, VoiceFx};
        let mut c = clip(1, 0, 0, SEC, one());
        c.audio.voice = Some(VoiceFx {
            effect: VoiceEffect::Hall,
            amount: 0.4,
        });
        let w = evaluate(
            &seq(Rational::FPS_30, std::slice::from_ref(&c)),
            Time::ZERO,
            100,
        );
        assert_eq!(w.audio[0].voice.unwrap().effect, VoiceEffect::Hall);
        assert!(serde_json::to_string(&w)
            .unwrap()
            .contains(r#""voice":{"effect":"hall","amount":0.4}"#));
        c.audio.voice = Some(VoiceFx {
            effect: VoiceEffect::Hall,
            amount: 0.0,
        });
        let w = evaluate(&seq(Rational::FPS_30, &[c]), Time::ZERO, 100);
        assert!(w.audio[0].voice.is_none());
    }

    #[test]
    fn a_denoised_clip_carries_its_strength() {
        let mut c = clip(1, 0, 0, SEC, one());
        c.audio.denoise = 0.6;
        let w = evaluate(&seq(Rational::FPS_30, &[c]), Time::ZERO, 100);
        assert_eq!(w.audio[0].denoise, 0.6);
        assert!(serde_json::to_string(&w)
            .unwrap()
            .contains("\"denoise\":0.6"));
    }

    #[test]
    fn the_track_gain_scales_every_segment_and_minus_inf_leaves_none() {
        let mut s = faded(0.5, 0, 0);
        let set = |s: &mut Sequence, db: f32| {
            for t in s.tracks.iter_mut().filter(|t| t.kind == TrackKind::Audio) {
                t.gain_db = db;
            }
        };
        set(&mut s, -12.0);
        let w = evaluate(&s, Time::ZERO, 100);
        let want = 0.5 * 10f32.powf(-12.0 / 20.0);
        assert!((w.audio[0].gain - want).abs() < 1e-7);
        assert!((w.audio[0].gain_at(50) - want).abs() < 1e-7);
        set(&mut s, 12.0);
        let loud = evaluate(&s, Time::ZERO, 100).audio[0].gain;
        assert!((loud - 0.5 * 3.981_072).abs() < 1e-5);
        set(&mut s, app_model::MIN_TRACK_GAIN_DB);
        assert!(evaluate(&s, Time::ZERO, 100).audio.is_empty());
        set(&mut s, 0.0);
        assert_eq!(evaluate(&s, Time::ZERO, 100).audio[0].gain, 0.5);
    }

    #[test]
    fn volume_is_the_gain_and_a_muted_clip_leaves_no_segment() {
        let w = evaluate(&faded(0.5, 0, 0), Time::ZERO, 100);
        assert_eq!(
            (w.audio[0].gain, w.audio[0].fade_in, w.audio[0].fade_out),
            (0.5, 0, 0)
        );
        assert_eq!(w.audio[0].gain_at(0), 0.5);
        assert_eq!(w.audio[0].gain_at(99), 0.5);
        assert!(evaluate(&faded(0.0, 0, 0), Time::ZERO, 100)
            .audio
            .is_empty());
        // plain clips are unchanged: gain 1, no fades
        let plain = evaluate(
            &seq(Rational::FPS_30, &[clip(1, 0, 0, SEC, one())]),
            Time::ZERO,
            100,
        );
        assert_eq!((plain.audio[0].gain, plain.audio[0].fade_in), (1.0, 0));
    }

    #[test]
    fn fades_are_linear_ramps_from_the_clips_own_ends() {
        // fade in 0.1 s = 4800 samples, fade out 0.25 s = 12000 samples, volume 2 (the fades scale the volume).
        let s = faded(2.0, SEC / 10, SEC / 4);
        let seg = evaluate(&s, Time::ZERO, 48_000).audio[0];
        assert_eq!(
            (seg.fade_in, seg.fade_out, seg.clip_len),
            (4800, 12_000, 48_000)
        );
        assert_eq!(seg.gain_at(0), 0.0);
        assert_eq!(seg.gain_at(2400), 1.0); // half way up: 2.0 * 0.5
        assert_eq!(seg.gain_at(4800), 2.0);
        assert_eq!(seg.gain_at(30_000), 2.0);
        assert_eq!(seg.gain_at(48_000 - 12_000 - 1), 2.0);
        assert!((seg.gain_at(48_000 - 6_001) - 1.0).abs() < 1e-3); // half way down
        assert_eq!(seg.gain_at(47_999), 0.0);
    }

    #[test]
    fn the_envelope_is_the_same_however_the_audio_is_cut_into_windows() {
        let s = faded(1.0, SEC / 10, SEC / 10);
        let whole = evaluate(&s, Time::ZERO, 48_000).audio[0];
        // 480-sample windows (10 ms): every sample of every window must match the one big window.
        for w in 0..100u32 {
            let t = Time::from_sample_index(i64::from(w) * 480, 48_000).unwrap();
            let seg = evaluate(&s, t, 480).audio[0];
            for i in 0..480 {
                assert_eq!(
                    seg.gain_at(i),
                    whole.gain_at(w * 480 + i),
                    "window {w} sample {i}"
                );
            }
        }
    }

    #[test]
    fn fades_longer_than_the_clip_are_shortened_in_proportion() {
        // A trim left 0.8 s + 0.8 s of fade on a 1 s clip: they share it 50 / 50 and never overlap.
        let seg = evaluate(&faded(1.0, SEC * 8 / 10, SEC * 8 / 10), Time::ZERO, 10).audio[0];
        assert_eq!(seg.fade_in + seg.fade_out, 48_000);
        assert_eq!(seg.fade_in, 24_000);
    }

    #[test]
    fn media_at_29_97_inside_a_30_fps_sequence_repeats_a_media_frame_about_every_33_seconds() {
        // Clip plays media 1:1 from source 0. The decoder maps source ticks to the media frame (floor at 29.97).
        let s = seq(Rational::FPS_30, &[clip(1, 0, 0, 60 * SEC, one())]);
        let (mut skipped, mut dup, mut prev) = (0, 0, -1i64);
        for f in 0..1800 {
            let r = evaluate(&s, Time::from_ticks(f * fd(30)), 0);
            let m = r.layers[0]
                .source_time
                .frame_index(Rational::FPS_29_97)
                .unwrap();
            match m - prev {
                0 => dup += 1,
                1 => {}
                2 => skipped += 1,
                d => panic!("jump {d} at {f}"),
            }
            prev = m;
        }
        // 30 vs 29.97: the sequence runs 0.1% faster than the media, so a media frame repeats about every 1001 sequence frames (two in 60 s).
        assert_eq!((dup, skipped), (2, 0)); // 1800 frames * (1 - 1001/1000.. ) = 1.8 repeats
        assert_eq!(prev, 1797); // 59.9667 s * 29.97
    }

    #[test]
    fn media_at_24_in_a_60_fps_sequence_repeats_each_frame_2_or_3_times_and_never_skips() {
        let s = seq(Rational::FPS_60, &[clip(1, 0, 0, 10 * SEC, one())]);
        let mut counts = [0usize; 24];
        let mut prev = -1;
        for f in 0..60 {
            let r = evaluate(&s, Time::from_ticks(f * fd(60)), 0);
            let m = r.layers[0]
                .source_time
                .frame_index(Rational::FPS_24)
                .unwrap();
            assert!(m == prev || m == prev + 1);
            prev = m;
            counts[m as usize] += 1;
        }
        assert!(counts.iter().all(|&c| c == 2 || c == 3), "{counts:?}");
        assert_eq!(counts.iter().sum::<usize>(), 60);
    }

    #[test]
    fn a_ramped_clip_keeps_its_sound_and_carries_the_ramp_and_its_length() {
        let r = app_model::SpeedRamp {
            points: vec![
                app_model::RampPoint {
                    at: 0,
                    speed: 500,
                    smooth: true,
                },
                app_model::RampPoint {
                    at: 1000,
                    speed: 2000,
                    smooth: false,
                },
            ],
        };
        let mut c = clip(1, 0, 0, 2 * SEC, one());
        c.ramp = Some(Box::new(r.clone()));
        let mut rev = clip(2, 4 * SEC, 0, 2 * SEC, one());
        rev.ramp = Some(Box::new(r.clone()));
        let mut s = seq(Rational::FPS_30, &[c, rev]);
        for c in s.tracks.iter_mut().flat_map(|t| t.clips.iter_mut()) {
            if c.id == ClipId(Id::from_u128(101_002)) {
                c.reverse = true;
            }
        }
        let w = evaluate(&s, Time::ZERO, 4);
        assert_eq!(w.audio.len(), 1, "one ramped clip is heard");
        assert_eq!(w.audio[0].ramp.unwrap().to_ramp(), r);
        assert_eq!(w.audio[0].clip_duration, Time::from_ticks(2 * SEC));
        assert_eq!(w.audio[0].clip_source_len, Time::from_ticks(2 * SEC));
        let json = serde_json::to_value(w.audio[0]).unwrap();
        assert_eq!(json["ramp"]["points"].as_array().unwrap().len(), 2);
        // Reversed ramps stay silent like reverse (docs/features/speed-ramps.md).
        assert!(evaluate(&s, Time::from_ticks(4 * SEC), 4).audio.is_empty());
    }

    #[test]
    fn speed_scales_source_time_and_floors() {
        let half = Rational { num: 1, den: 2 };
        let s = seq(
            Rational::FPS_30,
            &[
                clip(1, SEC, 0, 2 * SEC, half),
                clip(2, 4 * SEC, 3, 10, Rational { num: 3, den: 2 }),
            ],
        );
        let r = evaluate(&s, Time::from_ticks(SEC + fd(30) * 6), 0);
        assert_eq!(r.layers[0].source_time, Time::from_ticks(fd(30) * 3));
        // Audio with speed: second sample of the window is 2 * speed ticks... source advance is delta * speed.
        let w = evaluate(&s, Time::from_ticks(SEC), 4);
        assert_eq!(w.audio[0].source_start, Time::ZERO);
        assert_eq!(w.audio[0].speed, half);
        // The stretcher's view of the clip: its whole source window (2 s of timeline at 1/2x reads 1 s of source).
        assert_eq!(w.audio[0].clip_source_in, Time::ZERO);
        assert_eq!(w.audio[0].clip_source_len, Time::from_ticks(SEC));
        assert_eq!(w.audio[0].clip_offset, 0);
        // Floor on a fractional result (3 + floor(7*3/2) = 13).
        let tiny = source_at(Time::from_ticks(3), 7, Rational { num: 3, den: 2 });
        assert_eq!(tiny, Some(Time::from_ticks(13)));
    }

    #[test]
    fn muted_tracks_and_window_edges() {
        let mut s = seq(Rational::FPS_30, &[clip(1, 0, 0, SEC, one())]);
        let w = evaluate(&s, Time::ZERO, 0);
        assert!(w.audio.is_empty(), "no window, no audio");
        assert_eq!(w.layers.len(), 1);
        s.tracks[0].muted = true;
        s.tracks[1].muted = true;
        let m = evaluate(&s, Time::ZERO, 100);
        assert!(m.layers.is_empty() && m.audio.is_empty());
        s.tracks[1].muted = false;
        // A window starting exactly at the clip's end is silent; one ending exactly at its start too.
        assert!(evaluate(&s, Time::from_ticks(SEC), 100).audio.is_empty());
        let s2 = seq(Rational::FPS_30, &[clip(1, SEC, 0, SEC, one())]);
        assert!(evaluate(&s2, Time::from_ticks(SEC - 100 * 14_700), 100)
            .audio
            .is_empty());
        let edge = evaluate(&s2, Time::from_ticks(SEC - 100 * 14_700), 101);
        assert_eq!((edge.audio[0].out_start, edge.audio[0].len), (100, 1));
    }

    #[test]
    fn windows_tile_without_gaps_or_overlaps() {
        // Cuts at odd ticks; walking the timeline in windows of 1024 must cover each sample of each clip exactly once.
        let (a, b) = (
            clip(1, 12_345, 0, 3 * SEC + 7, one()),
            clip(2, 3 * SEC + 12_352 + 99, 0, SEC, one()),
        );
        let s = seq(Rational::FPS_25, &[a, b]);
        let (mut covered, mut w) = (0i64, evaluate(&s, Time::ZERO, 0));
        for k in 0..(5 * 48_000 / 1024) {
            evaluate_into(
                &s,
                Time::from_sample_index(k * 1024, 48_000).unwrap(),
                1024,
                &mut w,
            );
            let mut last_end = 0;
            for seg in &w.audio {
                assert!(seg.out_start >= last_end && seg.out_start + seg.len <= 1024);
                last_end = seg.out_start + seg.len;
                covered += i64::from(seg.len);
            }
        }
        let expect =
            |start: i64, dur: i64| ceil_sample(start + dur, 48_000) - ceil_sample(start, 48_000);
        assert_eq!(
            covered,
            expect(12_345, 3 * SEC + 7) + expect(3 * SEC + 12_352 + 99, SEC)
        );
    }

    #[test]
    fn reusing_the_buffer_gives_the_same_answer_as_a_fresh_one() {
        let s = seq(
            Rational::FPS_30,
            &[clip(1, 0, 0, SEC, one()), clip(2, 2 * SEC, 0, SEC, one())],
        );
        let mut out = FrameDescription::default();
        for t in [0, SEC / 2, SEC + 5, 2 * SEC, 5 * SEC, SEC / 3] {
            evaluate_into(&s, Time::from_ticks(t), 700, &mut out);
            assert_eq!(out, evaluate(&s, Time::from_ticks(t), 700));
        }
    }

    /// M1-004 perf: per-call cost at 5k clips (1 video + 1 audio track of 5000 clips each, and 20 tracks x 250).
    /// Numbers print with `--nocapture`; the bound is loose enough for debug builds.
    #[test]
    fn perf_at_5k_clips() {
        use std::time::Instant;
        let clips: Vec<Clip> = (0..5000)
            .map(|i| clip(i, i as i64 * 2 * fd(30), 0, fd(30) + fd(60), one()))
            .collect();
        let mut s = seq(Rational::FPS_30, &clips);
        let mut out = FrameDescription::default();
        let n = 20_000;
        let t0 = Instant::now();
        for i in 0..n {
            let t = (i * 7919 % 10_000) as i64 * fd(30) + 3;
            evaluate_into(&s, Time::from_ticks(t), 1024, &mut out);
            std::hint::black_box(&out);
        }
        let single = t0.elapsed() / n as u32;
        // 20 tracks of 250 clips: 10 video + 10 audio.
        let proto = s.tracks[0].clone();
        s.tracks.clear();
        for k in 0..20u32 {
            let mut tr = proto.clone();
            tr.kind = if k % 2 == 0 {
                TrackKind::Video
            } else {
                TrackKind::Audio
            };
            tr.clips.truncate(250);
            s.tracks.push(tr);
        }
        let t0 = Instant::now();
        for i in 0..n {
            evaluate_into(
                &s,
                Time::from_ticks((i % 250) as i64 * 2 * fd(30)),
                1024,
                &mut out,
            );
            std::hint::black_box(&out);
        }
        let multi = t0.elapsed() / n as u32;
        eprintln!("M1-004 perf: 5000 clips/track mean {single:?}; 20 tracks x 250 clips mean {multi:?} (debug_assertions={})", cfg!(debug_assertions));
        assert!(single.as_micros() < 100 && multi.as_micros() < 200);
    }

    /// The workspace forbids `unsafe`, so no counting allocator: instead, after warm-up the output vectors keep their buffer
    /// (pointer and capacity) across thousands of calls, and the function itself builds nothing but pushes into them.
    #[test]
    fn output_buffers_are_reused_without_growing() {
        let clips: Vec<Clip> = (0..1000)
            .map(|i| clip(i, i as i64 * 20_000_000, 0, 15_000_000, one()))
            .collect();
        let s = seq(Rational::FPS_30, &clips);
        let mut out = FrameDescription::default();
        evaluate_into(&s, Time::from_ticks(40_000_000), 4096, &mut out);
        let marks = |o: &FrameDescription| {
            (
                o.layers.as_ptr(),
                o.layers.capacity(),
                o.audio.as_ptr(),
                o.audio.capacity(),
            )
        };
        let before = marks(&out);
        for i in 0..2000 {
            evaluate_into(&s, Time::from_ticks(i * 10_000_000 + 5), 4096, &mut out);
        }
        assert_eq!(marks(&out), before);
    }
}
