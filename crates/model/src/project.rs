//! The project document: `Project -> Sequence -> Track -> Clip`, plus the media it references.
//! Plain data. It is changed only by ops (ADR 0006, `app-timeline`), never directly by the UI.

use crate::audio::ClipAudio;
use crate::effects::{BlendMode, ClipTransition, EffectInstance};
use crate::ids::{ClipId, GroupId, LinkId, MarkerId, MediaId, ProjectId, SequenceId, TrackId};
use crate::mask::Mask;
use crate::ramp::SpeedRamp;
use crate::text::TextContent;
use crate::time::{Rational, Time};
use crate::transform::ClipTransform;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fmt;

/// Version of the document schema. Bump (and add a migration + fixture, M1-005) on any incompatible change.
pub const SCHEMA_VERSION: u32 = 22;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Project {
    /// The schema this document was written with; readers migrate older versions and refuse newer ones.
    pub schema_version: u32,
    pub id: ProjectId,
    pub name: String,
    /// Every media file used by any clip. Clips refer to these by id and never embed paths.
    pub media: Vec<MediaRef>,
    pub sequences: Vec<Sequence>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Resolution {
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Sequence {
    pub id: SequenceId,
    pub name: String,
    pub frame_rate: Rational,
    pub resolution: Resolution,
    /// True once the user chose the canvas size (an aspect/size preset or a custom one). While false the first picture imported sets
    /// `resolution` ("match first clip", the zero-question default). Absent in older files = false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub size_fixed: bool,
    /// Same for `frame_rate`: true once the user picked a frame rate; while false the first picture imported sets it.
    #[serde(default, skip_serializing_if = "is_false")]
    pub rate_fixed: bool,
    pub sample_rate: u32,
    /// Bottom-to-top for video (later tracks draw over earlier ones). Any number of tracks of either kind.
    pub tracks: Vec<Track>,
    /// Markers and chapters (TL-07, M2-007, `docs/features/markers.md`), ordered by time then id. Absent in older files = none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub markers: Vec<Marker>,
    /// The in/out range (render range, loop range). `None` = the whole sequence. Absent in older files = none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<TimeRange>,
    /// True while playback loops over `range` (needs a range). Absent = false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub loop_range: bool,
    /// What shows where no clip covers the canvas (TL-19, `docs/features/background.md`). Absent in older files = black.
    #[serde(default, skip_serializing_if = "Background::is_default")]
    pub background: Background,
}

/// How the empty part of the canvas is filled.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum BackgroundMode {
    /// Opaque black (the M1 behaviour).
    #[default]
    Black,
    /// One flat colour, `Background::colour`.
    Colour,
    /// The bottom-most picture of the frame, scaled to fill the canvas and blurred by `Background::blur`.
    Blur,
    /// A picture from the project's media (`Background::image`), placed by `Background::image_fit` (M2.1 T3-02).
    Image,
}

/// How an image background covers the canvas.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ImageFit {
    /// Enlarged to cover the whole canvas (centred, the overflow cut off).
    #[default]
    Fill,
    /// Shown whole inside the canvas, black around it.
    Fit,
    /// Enlarged to cover the canvas and blurred by `Background::blur` (dimmed like the `Blur` mode).
    Blur,
}

impl ImageFit {
    fn is_fill(&self) -> bool {
        *self == ImageFit::Fill
    }
}

/// The project background (TL-19): shown behind every layer, so only where the layers leave the canvas uncovered.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Background {
    #[serde(default)]
    pub mode: BackgroundMode,
    /// sRGB 8-bit red, green, blue; used by `Colour`.
    #[serde(default)]
    pub colour: [u8; 3],
    /// Blur strength 0..=100 (50 = the default look); used by `Blur`.
    #[serde(default = "default_blur")]
    pub blur: u8,
    /// The media item (a picture) shown by `Image`: a reference, never the bytes. Kept when the mode changes, so switching back restores it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<MediaId>,
    /// How `image` covers the canvas. Absent = fill.
    #[serde(default, skip_serializing_if = "ImageFit::is_fill")]
    pub image_fit: ImageFit,
}

/// Largest `Background::blur`.
pub const MAX_BLUR: u8 = 100;
fn default_blur() -> u8 {
    50
}

impl Default for Background {
    fn default() -> Self {
        Self {
            mode: BackgroundMode::Black,
            colour: [0, 0, 0],
            blur: default_blur(),
            image: None,
            image_fit: ImageFit::Fill,
        }
    }
}

impl Background {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// Most markers one sequence may hold, and the longest marker name (characters).
pub const MAX_MARKERS: usize = 10_000;
pub const MAX_MARKER_NAME: usize = 120;

/// A plain marker (a flag on the ruler), a chapter (also exported as a chapter mark) or a beat (M3 T3-03, schema 17: put by "Detect beats"
/// on a music clip's beats; a thin tick on the ruler, a snap target, what "Cut to beat" cuts on; never exported as a chapter).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MarkerKind {
    #[default]
    Marker,
    Chapter,
    Beat,
}

impl MarkerKind {
    fn is_marker(&self) -> bool {
        *self == MarkerKind::Marker
    }
}

/// A point on the sequence's timeline (ticks, `>= 0`) with a name and an optional colour.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Marker {
    pub id: MarkerId,
    pub time: Time,
    #[serde(default, skip_serializing_if = "MarkerKind::is_marker")]
    pub kind: MarkerKind,
    /// 0-120 characters, no surrounding spaces. Empty is allowed (an unnamed marker).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// `#rrggbb`; `None` = the default colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colour: Option<String>,
}

/// A half-open stretch of the timeline: `start <= t < end`, `0 <= start < end`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct TimeRange {
    pub start: Time,
    pub end: Time,
}

/// Name and colour rules shared by validation and the `AddMarker` / `SetMarkerProps` ops.
pub fn marker_props_ok(name: &str, colour: Option<&str>) -> bool {
    name.trim() == name
        && name.chars().count() <= MAX_MARKER_NAME
        && colour.is_none_or(is_track_colour)
}

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_zero_db(db: &f32) -> bool {
    *db == 0.0
}

/// Bounds of `Track::gain_db` (the mixer fader). The bottom is "-inf": a track there is silent.
pub const MIN_TRACK_GAIN_DB: f32 = -60.0;
pub const MAX_TRACK_GAIN_DB: f32 = 12.0;

/// True for a gain the mixer can hold: finite and within `MIN_TRACK_GAIN_DB..=MAX_TRACK_GAIN_DB`.
pub fn track_gain_ok(db: f32) -> bool {
    db.is_finite() && (MIN_TRACK_GAIN_DB..=MAX_TRACK_GAIN_DB).contains(&db)
}

/// The linear factor of a mixer gain: `10^(db/20)`, 0 at (or under) `MIN_TRACK_GAIN_DB`. The TypeScript twin is `trackGainLinear`
/// (`packages/engine-client/src/audio-gain.ts`).
pub fn track_gain_linear(db: f32) -> f32 {
    if db <= MIN_TRACK_GAIN_DB {
        0.0
    } else {
        10f32.powf(db / 20.0)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TrackKind {
    Video,
    Audio,
    /// Titles (M3 T1-03, schema 9): every clip carries `text` and no media (`MediaId::NONE`); it draws like a picture in stack order.
    Text,
}

/// Bounds of `Track::height` (UI pixels).
pub const MIN_TRACK_HEIGHT: u32 = 24;
pub const MAX_TRACK_HEIGHT: u32 = 400;
/// Longest track name, in characters.
pub const MAX_TRACK_NAME: usize = 64;

/// True for `#rrggbb` (hex digits of either case).
pub fn is_track_colour(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

impl Track {
    /// Whether the track takes part in the output (drawn / heard) given whether another track of its kind is soloed.
    pub fn is_live(&self, kind_has_solo: bool) -> bool {
        !self.muted && !self.hidden && (!kind_has_solo || self.solo)
    }
}

impl Sequence {
    /// True when some track of `kind` is soloed.
    pub fn has_solo(&self, kind: TrackKind) -> bool {
        self.tracks.iter().any(|t| t.kind == kind && t.solo)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Track {
    pub id: TrackId,
    pub kind: TrackKind,
    pub name: String,
    /// Silent (audio) / not drawn (video). The track keeps its clips and its place in the stack.
    pub muted: bool,
    pub locked: bool,
    /// Out of the output entirely (eye off): neither drawn nor heard. Added in schema 2; absent = false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
    /// While any track of a kind is soloed, only the soloed tracks of that kind are drawn / heard. Schema 2; absent = false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub solo: bool,
    /// Row height in UI pixels (`MIN_TRACK_HEIGHT..=MAX_TRACK_HEIGHT`); `None` = the view's default for the kind. Schema 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// Label colour as `#rrggbb`; `None` = the theme's default for the kind. Schema 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colour: Option<String>,
    /// Marks a text track as a subtitle track (M3 T1-05, schema 10, `docs/features/subtitles.md`) and holds its one track-wide style
    /// (`text` is unused and kept empty). Every cue clip on the track carries this style with its own words; `Op::SetSubtitleStyle`
    /// changes them all at once. Only on `TrackKind::Text`; absent on every other track.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_style: Option<Box<TextContent>>,
    /// Mixer gain in dB (M3 AU-02, schema 11, `docs/features/mixer.md`): `MIN_TRACK_GAIN_DB..=MAX_TRACK_GAIN_DB`, 0 = as recorded (not
    /// written). At `MIN_TRACK_GAIN_DB` the track is silent (the fader's "-inf"). Only audio tracks are heard; on others it is kept but unused.
    #[serde(default, skip_serializing_if = "is_zero_db")]
    pub gain_db: f32,
    /// Marks an audio track as **music** that ducks under the voice (M3 T2-02, schema 12, `docs/features/mixer.md`); `None` = a plain track
    /// (its clips count as voice for the music tracks). Only on `TrackKind::Audio`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duck: Option<crate::audio::TrackDuck>,
    /// A sound preset on the whole track (M3 T2-03, schema 15, `docs/features/mixer.md`): applied to each of its clips after the clip's
    /// own preset. Only on `TrackKind::Audio`; `None` = plain (not written).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fx: Option<crate::audio::AudioFx>,
    /// Sorted by `start`, never overlapping (see [`Project::validate`]).
    pub clips: Vec<Clip>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Clip {
    pub id: ClipId,
    pub media: MediaId,
    /// Where the clip starts on the sequence timeline.
    pub start: Time,
    /// Where in the source media the clip starts.
    pub source_in: Time,
    /// Length on the timeline (source length is `duration * speed`).
    pub duration: Time,
    /// Playback speed: positive (1/1 by default), or 0/1 for a freeze frame that holds the picture at `source_in` for the whole clip
    /// (`docs/features/speed.md`, schema 7). A frozen clip has no sound and reads no source range.
    #[serde(default = "unit_speed")]
    pub speed: Rational,
    /// Plays the source window backwards (schema 7, `docs/features/speed.md`). A reversed clip stores its window mirrored: it reads source
    /// `[-(source_in + duration * speed), -source_in)`, so `source_in` is negative and every trim, split, roll and slip keeps the same linear
    /// rule as a forward clip. Its sound is silent. Not written when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub reverse: bool,
    /// Clips sharing a link edit as one (TL-05, `docs/features/timeline-ops.md`): the picture and the sound of one import. `None` = alone.
    /// Only the editing layer acts on it; evaluation and export ignore it. Absent in files made before linking existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<LinkId>,
    /// Clips sharing a group move, trim and delete together (T2-01, `docs/features/timeline-ops.md`): any clips the person grouped, each
    /// picture always with its linked sound. `None` = not grouped. Editing layer only, like `link`. Absent in files made before groups.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<GroupId>,
    /// Position, scale, rotation, crop, flip, opacity and fit (M2-003). The identity is the default and is not written.
    #[serde(default, skip_serializing_if = "transform_is_identity")]
    pub transform: Box<ClipTransform>,
    /// Volume and fades (round 16, schema 6). The plain clip is the default and is not written.
    #[serde(default, skip_serializing_if = "ClipAudio::is_default")]
    pub audio: ClipAudio,
    /// What a text clip writes and how (M3 T1-03, schema 9, `docs/features/text.md`). `Some` exactly on text tracks, whose clips have
    /// `media == MediaId::NONE` and speed 1 (`source_in` is kept by trims but read by nothing). Absent on every other clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<Box<TextContent>>,
    /// Effects on the clip's picture, in drawing order (M4 T1-01, schema 18, `docs/features/effects.md`). Not written while empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<EffectInstance>,
    /// How the clip comes in over the layer below it (M4 T1-01, schema 18). Absent = a cut.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition: Option<Box<ClipTransition>>,
    /// How the clip's picture combines with the layers below it (M4 T1-07, schema 19). Absent = normal.
    #[serde(default, skip_serializing_if = "BlendMode::is_normal")]
    pub blend: BlendMode,
    /// Masks on the clip's picture, applied after its effects (M4 T2-02, schema 20, `docs/features/masks.md`). Not written while empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub masks: Vec<Mask>,
    /// An adjustment layer (M4 T2-03, schema 21, `docs/features/nested.md`): a clip on a video track with no media (`MediaId::NONE`) whose effects,
    /// masks, opacity and blend apply to everything drawn below it on the canvas for its time range. Not written when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub adjustment: bool,
    /// A nested clip (M4 T2-03, schema 21): its picture and sound are the sequence with this id (one of the project's other sequences), read from
    /// `source_in` on; `media` is `MediaId::NONE`. Effects, masks, transform and blend apply to it as one picture. Absent on every other clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nested: Option<SequenceId>,
    /// A speed ramp (M4 T3-03, schema 22, `docs/features/speed-ramps.md`): the pace over the clip's own time. The clip keeps its length and
    /// its source window; the ramp only spreads the window unevenly. Media clips with a speed above 0 only; silent while set. Absent = constant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ramp: Option<Box<SpeedRamp>>,
}

/// Deepest nesting: a sequence may hold a nested clip whose sequence holds one, and so on, this many levels below the top (M4 T2-03).
pub const MAX_NEST_DEPTH: usize = 3;

/// Boxed so a `Clip` (and every `Op` carrying one) stays small: a transform is a dozen animatable numbers.
#[allow(clippy::borrowed_box)]
fn transform_is_identity(t: &Box<ClipTransform>) -> bool {
    t.is_identity()
}

fn unit_speed() -> Rational {
    Rational { num: 1, den: 1 }
}

impl Clip {
    /// First tick after the clip on the timeline (`None` on overflow).
    pub fn end(&self) -> Option<Time> {
        self.start.checked_add(self.duration)
    }

    /// A text clip (it has `text` and no media).
    pub fn is_text(&self) -> bool {
        self.text.is_some()
    }

    /// A clip whose picture is not a media file: a title, an adjustment layer or a nested sequence.
    pub fn is_synthetic(&self) -> bool {
        self.text.is_some() || self.adjustment || self.nested.is_some()
    }

    /// A freeze frame: speed 0, the picture at `source_in` held for the whole clip.
    pub fn is_freeze(&self) -> bool {
        self.speed.num == 0
    }

    /// Source ticks the clip reads (`duration * speed`, floored; 0 for a freeze frame). `None` on overflow.
    pub fn source_len(&self) -> Option<Time> {
        let n = i128::from(self.duration.ticks()) * i128::from(self.speed.num);
        i64::try_from(n / i128::from(self.speed.den.max(1)))
            .ok()
            .map(Time::from_ticks)
    }

    /// The real source range `[lo, hi)` the clip reads, whatever its direction (`lo == hi == source_in` for a freeze frame).
    pub fn source_window(&self) -> Option<(Time, Time)> {
        let len = self.source_len()?;
        let a = self.source_in.checked_add(len)?;
        if self.reverse {
            Some((
                Time::from_ticks(a.ticks().checked_neg()?),
                Time::from_ticks(self.source_in.ticks().checked_neg()?),
            ))
        } else {
            Some((self.source_in, a))
        }
    }

    /// Source time shown `delta` timeline ticks into the clip: `source_in + floor(delta * speed)` forward, the mirror
    /// `-(source_in + floor(delta * speed)) - 1` reversed (so the first tick shows the last source tick of the window), `source_in` frozen.
    /// Exact integer maths; `None` on overflow.
    pub fn source_at(&self, delta: i64) -> Option<Time> {
        let off = match &self.ramp {
            Some(r) if self.speed.num > 0 => {
                r.source_offset(delta, self.duration.ticks(), self.source_len()?.ticks())?
            }
            _ => {
                let n = i128::from(delta) * i128::from(self.speed.num);
                i64::try_from(n.div_euclid(i128::from(self.speed.den.max(1)))).ok()?
            }
        };
        let fwd = self.source_in.ticks().checked_add(off)?;
        Some(Time::from_ticks(if self.reverse {
            fwd.checked_neg()?.checked_sub(1)?
        } else {
            fwd
        }))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Video,
    Audio,
    Image,
}

/// A source file as the project knows it. The bytes live outside the project; `uri` is resolved by the host.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaRef {
    pub id: MediaId,
    pub kind: MediaKind,
    pub name: String,
    /// Host-resolved locator: a path relative to the project, a file handle key (web) or similar. Opaque to the model.
    pub uri: String,
    /// Content hash (hex) used to relink moved files; `None` until computed.
    #[serde(default)]
    pub hash: Option<String>,
    /// Source length; `None` for stills and until probed.
    #[serde(default)]
    pub duration: Option<Time>,
    /// Free-form labels the user put on the item in the media bin (`docs/features/media-bin.md`), trimmed, unique, at most `MAX_TAGS`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ModelError {
    UnsupportedVersion(u32),
    DuplicateId(String),
    UnknownMedia {
        clip: ClipId,
        media: MediaId,
    },
    BadClip {
        clip: ClipId,
        why: &'static str,
    },
    Overlap {
        track: TrackId,
        clip: ClipId,
    },
    KindMismatch {
        clip: ClipId,
    },
    BadSequence {
        sequence: SequenceId,
        why: &'static str,
    },
    BadTrack {
        track: TrackId,
        why: &'static str,
    },
}

impl fmt::Display for ModelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for ModelError {}

impl Project {
    /// An empty project with one sequence holding one video and one audio track (the M1 shape).
    pub fn new(
        src: &mut impl crate::ids::IdSource,
        name: &str,
        frame_rate: Rational,
        resolution: Resolution,
    ) -> Project {
        let track = |src: &mut dyn crate::ids::IdSource, kind, name: &str| Track {
            id: TrackId(src.next_id()),
            kind,
            name: name.to_string(),
            muted: false,
            locked: false,
            hidden: false,
            solo: false,
            height: None,
            colour: None,
            subtitle_style: None,
            gain_db: 0.0,
            duck: None,
            fx: None,
            clips: Vec::new(),
        };
        let id = ProjectId::new(src);
        let seq_id = SequenceId::new(src);
        let video = track(src, TrackKind::Video, "V1");
        let audio = track(src, TrackKind::Audio, "A1");
        Project {
            schema_version: SCHEMA_VERSION,
            id,
            name: name.to_string(),
            media: Vec::new(),
            sequences: vec![Sequence {
                id: seq_id,
                name: "Sequence 1".to_string(),
                frame_rate,
                resolution,
                size_fixed: false,
                rate_fixed: false,
                sample_rate: 48_000,
                tracks: vec![video, audio],
                markers: Vec::new(),
                range: None,
                loop_range: false,
                background: Background::default(),
            }],
        }
    }

    /// Checks every invariant the rest of the engine relies on. Cheap (linear); run after load and in tests.
    pub fn validate(&self) -> Result<(), ModelError> {
        if self.schema_version != SCHEMA_VERSION {
            return Err(ModelError::UnsupportedVersion(self.schema_version));
        }
        let mut seen = HashSet::new();
        let mut unique = |id: crate::Id| {
            seen.insert(id)
                .then_some(())
                .ok_or_else(|| ModelError::DuplicateId(id.to_string()))
        };
        unique(self.id.0)?;
        for m in &self.media {
            if m.id == MediaId::NONE {
                return Err(ModelError::DuplicateId(m.id.to_string()));
            }
            unique(m.id.0)?;
        }
        for s in &self.sequences {
            unique(s.id.0)?;
            if s.frame_rate.num <= 0
                || s.sample_rate == 0
                || s.resolution.width == 0
                || s.resolution.height == 0
            {
                return Err(ModelError::BadSequence {
                    sequence: s.id,
                    why: "frame rate, sample rate and size must be positive",
                });
            }
            self.validate_markers(s)?;
            for t in &s.tracks {
                unique(t.id.0)?;
                if t.height
                    .is_some_and(|h| !(MIN_TRACK_HEIGHT..=MAX_TRACK_HEIGHT).contains(&h))
                {
                    return Err(ModelError::BadTrack {
                        track: t.id,
                        why: "height out of range",
                    });
                }
                if t.colour.as_deref().is_some_and(|c| !is_track_colour(c)) {
                    return Err(ModelError::BadTrack {
                        track: t.id,
                        why: "colour must be #rrggbb",
                    });
                }
                if !track_gain_ok(t.gain_db) {
                    return Err(ModelError::BadTrack {
                        track: t.id,
                        why: "gain must be -60..=12 dB",
                    });
                }
                if t.duck
                    .is_some_and(|d| t.kind != TrackKind::Audio || !d.is_in_range())
                {
                    return Err(ModelError::BadTrack {
                        track: t.id,
                        why: "ducking belongs on an audio track and must be in range",
                    });
                }
                if t.fx
                    .is_some_and(|f| t.kind != TrackKind::Audio || !f.is_in_range())
                {
                    return Err(ModelError::BadTrack {
                        track: t.id,
                        why:
                            "a sound preset belongs on an audio track and its amount must be 0..=1",
                    });
                }
                if let Some(style) = &t.subtitle_style {
                    if t.kind != TrackKind::Text || style.validate().is_err() {
                        return Err(ModelError::BadTrack {
                            track: t.id,
                            why: "a subtitle style belongs on a text track and must be in range",
                        });
                    }
                }
                let mut prev_end = Time::ZERO;
                for c in &t.clips {
                    unique(c.id.0)?;
                    self.validate_clip(t, c, prev_end)?;
                    prev_end = c.end().ok_or(ModelError::BadClip {
                        clip: c.id,
                        why: "end overflows",
                    })?;
                }
            }
        }
        self.validate_nesting()
    }

    /// The sequence with this id.
    pub fn sequence(&self, id: SequenceId) -> Option<&Sequence> {
        self.sequences.iter().find(|s| s.id == id)
    }

    /// How many levels of nested clips lie below `seq` (0 = none), or `None` when a nested clip leads back to a sequence already on the path (a
    /// cycle) or names a sequence the project does not have. Stops counting past `MAX_NEST_DEPTH + 1`.
    pub fn nest_depth(&self, seq: SequenceId) -> Option<usize> {
        let mut path = Vec::new();
        self.nest_depth_from(seq, &mut path)
    }

    fn nest_depth_from(&self, seq: SequenceId, path: &mut Vec<SequenceId>) -> Option<usize> {
        if path.contains(&seq) {
            return None;
        }
        let s = self.sequence(seq)?;
        if path.len() > MAX_NEST_DEPTH {
            return Some(0); // already too deep: the caller reports it
        }
        path.push(seq);
        let mut deepest = 0;
        for c in s.tracks.iter().flat_map(|t| &t.clips) {
            if let Some(inner) = c.nested {
                deepest = deepest.max(1 + self.nest_depth_from(inner, path)?);
            }
        }
        path.pop();
        Some(deepest)
    }

    /// Whether a nested clip naming `inner` may go into `container`: `inner` exists, is not `container` and does not hold it at any depth (no
    /// cycle), and the deepest chain of nested clips through the new one stays within `MAX_NEST_DEPTH` (counting the levels above `container`).
    pub fn can_nest(&self, container: SequenceId, inner: SequenceId) -> bool {
        let Some(below) = self.nest_depth(inner) else {
            return false;
        };
        inner != container
            && !self.holds(inner, container, 0)
            && self.levels_above(container, 0) + 1 + below <= MAX_NEST_DEPTH
    }

    /// True when `seq` has a nested clip that leads to `target` (directly or deeper).
    fn holds(&self, seq: SequenceId, target: SequenceId, depth: usize) -> bool {
        if depth > MAX_NEST_DEPTH + 1 {
            return false;
        }
        self.sequence(seq).is_some_and(|s| {
            s.tracks
                .iter()
                .flat_map(|t| &t.clips)
                .filter_map(|c| c.nested)
                .any(|n| n == target || self.holds(n, target, depth + 1))
        })
    }

    /// The longest chain of nested clips from any sequence down to `seq` (0 when no clip nests it).
    fn levels_above(&self, seq: SequenceId, depth: usize) -> usize {
        if depth > MAX_NEST_DEPTH + 1 {
            return depth;
        }
        self.sequences
            .iter()
            .filter(|s| {
                s.tracks
                    .iter()
                    .flat_map(|t| &t.clips)
                    .any(|c| c.nested == Some(seq))
            })
            .map(|s| 1 + self.levels_above(s.id, depth + 1))
            .max()
            .unwrap_or(0)
    }

    /// The checks of [`Project::validate`] on one sequence's own fields (format, markers, range, background), not its tracks: for an op that
    /// adds a whole sequence.
    pub fn check_sequence_shell(&self, s: &Sequence) -> Result<(), ModelError> {
        if s.frame_rate.num <= 0
            || s.frame_rate.den <= 0
            || s.sample_rate == 0
            || s.resolution.width == 0
            || s.resolution.height == 0
        {
            return Err(ModelError::BadSequence {
                sequence: s.id,
                why: "frame rate, sample rate and size must be positive",
            });
        }
        self.validate_markers(s)
    }

    /// Nested clips name another sequence of the project, never lead back to themselves, and go at most `MAX_NEST_DEPTH` levels deep.
    fn validate_nesting(&self) -> Result<(), ModelError> {
        for s in &self.sequences {
            match self.nest_depth(s.id) {
                None => {
                    return Err(ModelError::BadSequence {
                        sequence: s.id,
                        why: "a nested clip names a missing sequence or leads back to its own",
                    })
                }
                Some(d) if d > MAX_NEST_DEPTH => {
                    return Err(ModelError::BadSequence {
                        sequence: s.id,
                        why: "nested clips go deeper than 3 levels",
                    })
                }
                Some(_) => {}
            }
        }
        Ok(())
    }

    fn validate_markers(&self, s: &Sequence) -> Result<(), ModelError> {
        let bad = |why| {
            Err(ModelError::BadSequence {
                sequence: s.id,
                why,
            })
        };
        if s.markers.len() > MAX_MARKERS {
            return bad("too many markers");
        }
        for w in s.markers.windows(2) {
            if (w[0].time, w[0].id) >= (w[1].time, w[1].id) {
                return bad("markers must be ordered by time then id");
            }
        }
        for m in &s.markers {
            if m.time < Time::ZERO {
                return bad("marker time must not be negative");
            }
            if !marker_props_ok(&m.name, m.colour.as_deref()) {
                return bad("marker name or colour is invalid");
            }
        }
        if let Some(r) = s.range {
            if r.start < Time::ZERO || r.end <= r.start {
                return bad("range must satisfy 0 <= start < end");
            }
        }
        if s.loop_range && s.range.is_none() {
            return bad("loop_range needs a range");
        }
        if s.background.blur > MAX_BLUR {
            return bad("background blur is above 100");
        }
        if let Some(id) = s.background.image {
            if !self
                .media
                .iter()
                .any(|m| m.id == id && m.kind != MediaKind::Audio)
            {
                return bad("background image is not a picture in the project's media");
            }
        } else if s.background.mode == BackgroundMode::Image {
            return bad("an image background needs an image");
        }
        Ok(())
    }

    fn validate_clip(&self, t: &Track, c: &Clip, prev_end: Time) -> Result<(), ModelError> {
        if let Some(text) = &c.text {
            if c.adjustment || c.nested.is_some() {
                return Err(ModelError::BadClip {
                    clip: c.id,
                    why: "a clip is one of: media, text, adjustment layer, nested sequence",
                });
            }
            return self.validate_text_clip(t, c, text, prev_end);
        }
        if c.adjustment || c.nested.is_some() {
            return self.validate_layer_clip(t, c, prev_end);
        }
        let media =
            self.media
                .iter()
                .find(|m| m.id == c.media)
                .ok_or(ModelError::UnknownMedia {
                    clip: c.id,
                    media: c.media,
                })?;
        let bad = |why| Err(ModelError::BadClip { clip: c.id, why });
        if c.duration <= Time::ZERO {
            return bad("duration must be positive");
        }
        if c.start < Time::ZERO {
            return bad("start must not be negative");
        }
        if c.speed.num < 0 || c.speed.den <= 0 {
            return bad("speed must be positive, or 0 for a freeze frame");
        }
        if c.is_freeze() && c.reverse {
            return bad("a freeze frame cannot be reversed");
        }
        if let Some(r) = &c.ramp {
            if r.validate().is_err() || c.is_freeze() || c.is_synthetic() {
                return bad("a speed ramp needs 2 to 4 ordered points on a clip that plays media");
            }
        }
        match c.source_window() {
            Some((lo, _)) if lo >= Time::ZERO => {}
            _ => return bad("the source window must not start before the media"),
        }
        if c.transform.validate().is_err() {
            return bad("transform has a value that is not finite or out of range");
        }
        if !c.audio.is_in_range() {
            return bad("volume or fade is not finite or out of range");
        }
        if c.start < prev_end {
            return Err(ModelError::Overlap {
                track: t.id,
                clip: c.id,
            });
        }
        let ok = match t.kind {
            TrackKind::Video => matches!(media.kind, MediaKind::Video | MediaKind::Image),
            TrackKind::Audio => matches!(media.kind, MediaKind::Audio | MediaKind::Video),
            TrackKind::Text => false,
        };
        if ok {
            Ok(())
        } else {
            Err(ModelError::KindMismatch { clip: c.id })
        }
    }

    /// An adjustment layer or a nested clip: on a video track, no media, forward at speed 1. An adjustment layer has no transition (it is not a
    /// picture to blend from or into).
    fn validate_layer_clip(&self, t: &Track, c: &Clip, prev_end: Time) -> Result<(), ModelError> {
        let bad = |why| Err(ModelError::BadClip { clip: c.id, why });
        if t.kind != TrackKind::Video || c.media != MediaId::NONE {
            return Err(ModelError::KindMismatch { clip: c.id });
        }
        if c.adjustment && c.nested.is_some() {
            return bad("a clip is one of: media, text, adjustment layer, nested sequence");
        }
        if c.duration <= Time::ZERO || c.start < Time::ZERO {
            return bad("duration must be positive and start not negative");
        }
        if c.source_in < Time::ZERO || c.speed != unit_speed() || c.reverse || c.ramp.is_some() {
            return bad("an adjustment layer or nested clip plays forward at speed 1");
        }
        if c.adjustment && c.transition.is_some() {
            return bad("an adjustment layer has no transition");
        }
        if c.transform.validate().is_err() {
            return bad("transform has a value that is not finite or out of range");
        }
        if !c.audio.is_in_range() {
            return bad("volume or fade is not finite or out of range");
        }
        if c.start < prev_end {
            return Err(ModelError::Overlap {
                track: t.id,
                clip: c.id,
            });
        }
        Ok(())
    }

    fn validate_text_clip(
        &self,
        t: &Track,
        c: &Clip,
        text: &TextContent,
        prev_end: Time,
    ) -> Result<(), ModelError> {
        let bad = |why| Err(ModelError::BadClip { clip: c.id, why });
        if t.kind != TrackKind::Text || c.media != MediaId::NONE {
            return Err(ModelError::KindMismatch { clip: c.id });
        }
        if c.duration <= Time::ZERO || c.start < Time::ZERO {
            return bad("duration must be positive and start not negative");
        }
        if c.source_in < Time::ZERO || c.speed != unit_speed() || c.reverse || c.ramp.is_some() {
            return bad("a text clip has no source: speed 1, forward");
        }
        if let Err(why) = text.validate() {
            return bad(why);
        }
        if c.transform.validate().is_err() {
            return bad("transform has a value that is not finite or out of range");
        }
        if c.start < prev_end {
            return Err(ModelError::Overlap {
                track: t.id,
                clip: c.id,
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ids::{Id, SeqIds};

    fn sample() -> Project {
        let mut ids = SeqIds::default();
        let mut p = Project::new(
            &mut ids,
            "Demo",
            Rational::FPS_30,
            Resolution {
                width: 1920,
                height: 1080,
            },
        );
        let v = MediaRef {
            id: MediaId::new(&mut ids),
            kind: MediaKind::Video,
            name: "a.mp4".into(),
            uri: "media/a.mp4".into(),
            hash: None,
            duration: Time::from_seconds(10),
            tags: vec![],
        };
        let clip = |ids: &mut SeqIds, start: i64| Clip {
            id: ClipId::new(ids),
            media: v.id,
            start: Time::from_seconds(start).unwrap(),
            source_in: Time::ZERO,
            duration: Time::from_seconds(2).unwrap(),
            speed: unit_speed(),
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
        };
        let (c1, mut c2) = (clip(&mut ids, 0), clip(&mut ids, 3));
        // linked video + its own audio on the audio track
        let link = Some(crate::LinkId::new(&mut ids));
        let c1 = Clip { link, ..c1 };
        let a1 = Clip {
            id: ClipId::new(&mut ids),
            ..c1.clone()
        };
        c2.link = None;
        p.sequences[0].tracks[0].clips = vec![c1, c2];
        p.sequences[0].tracks[1].clips = vec![a1];
        p.media.push(v);
        p
    }

    #[test]
    fn m1_shape_is_valid_and_round_trips() {
        let p = sample();
        p.validate().unwrap();
        let json = serde_json::to_string(&p).unwrap();
        let back: Project = serde_json::from_str(&json).unwrap();
        assert_eq!(back, p);
        assert!(json.contains(&format!("\"schema_version\":{SCHEMA_VERSION}")));
    }

    #[test]
    fn links_are_saved_and_a_file_without_them_loads_unlinked() {
        let p = sample();
        let mut v = serde_json::to_value(&p).unwrap();
        let linked = |v: &serde_json::Value, t: usize, c: usize| {
            v["sequences"][0]["tracks"][t]["clips"][c]
                .get("link")
                .cloned()
        };
        assert!(
            linked(&v, 0, 0).is_some() && linked(&v, 1, 0) == linked(&v, 0, 0),
            "the pair shares one link in the file"
        );
        assert!(
            linked(&v, 0, 1).is_none(),
            "an unlinked clip writes no link at all"
        );
        // A project made before linking existed has no `link` anywhere: it opens, nothing is linked.
        for t in 0..2 {
            for c in v["sequences"][0]["tracks"][t]["clips"]
                .as_array_mut()
                .unwrap()
            {
                c.as_object_mut().unwrap().remove("link");
            }
        }
        let old: Project = serde_json::from_value(v).unwrap();
        old.validate().unwrap();
        assert!(old.sequences[0]
            .tracks
            .iter()
            .flat_map(|t| &t.clips)
            .all(|c| c.link.is_none()));
    }

    #[test]
    fn unknown_fields_from_newer_writers_are_ignored_not_fatal() {
        let mut v = serde_json::to_value(sample()).unwrap();
        v["future_field"] = serde_json::json!({"x": 1});
        let back: Project = serde_json::from_value(v).unwrap();
        assert_eq!(back, sample());
    }

    #[test]
    fn duplicate_ids_across_the_document_are_rejected() {
        let mut p = sample();
        let mut t = p.sequences[0].tracks[0].clone();
        t.id = TrackId(p.id.0); // collides with the project id
        p.sequences[0].tracks.push(t);
        assert!(matches!(p.validate(), Err(ModelError::DuplicateId(_))));
    }

    #[test]
    fn rejects_broken_documents() {
        let edit = |f: &dyn Fn(&mut Project)| {
            let mut p = sample();
            f(&mut p);
            p.validate().unwrap_err()
        };
        assert!(matches!(
            edit(&|p| p.schema_version = SCHEMA_VERSION + 1),
            ModelError::UnsupportedVersion(v) if v == SCHEMA_VERSION + 1
        ));
        assert!(matches!(
            edit(&|p| p.media.clear()),
            ModelError::UnknownMedia { .. }
        ));
        assert!(matches!(
            edit(&|p| p.sequences[0].tracks[0].clips[1].start = Time::from_seconds(1).unwrap()),
            ModelError::Overlap { .. }
        ));
        assert!(matches!(
            edit(&|p| p.sequences[0].tracks[0].clips[0].duration = Time::ZERO),
            ModelError::BadClip { .. }
        ));
        assert!(matches!(
            edit(&|p| p.sequences[0].tracks[0].clips[0].speed = Rational { num: -1, den: 1 }),
            ModelError::BadClip { .. }
        ));
        assert!(matches!(
            edit(&|p| p.sequences[0].tracks[0].clips[0].audio.volume = 3.0),
            ModelError::BadClip { .. }
        ));
        assert!(matches!(
            edit(&|p| p.sequences[0].tracks[0].clips[0].audio.fade_out = Time::from_ticks(-1)),
            ModelError::BadClip { .. }
        ));
        assert!(matches!(
            edit(&|p| p.media[0].kind = MediaKind::Audio),
            ModelError::KindMismatch { .. }
        ));
        assert!(matches!(
            edit(&|p| p.sequences[0].sample_rate = 0),
            ModelError::BadSequence { .. }
        ));
    }

    #[test]
    fn touching_clips_are_not_overlapping() {
        let mut p = sample();
        p.sequences[0].tracks[0].clips[1].start = Time::from_seconds(2).unwrap();
        p.validate().unwrap();
    }

    #[test]
    fn markers_and_range_are_checked_and_written_only_when_used() {
        let mut p = sample();
        assert!(!serde_json::to_string(&p).unwrap().contains("markers"));
        let mut ids = crate::SeqIds::default();
        let mk = |ids: &mut crate::SeqIds, t: i64| Marker {
            id: MarkerId::new(ids),
            time: Time::from_ticks(t),
            kind: MarkerKind::Marker,
            name: String::new(),
            colour: None,
        };
        let (a, b) = (mk(&mut ids, 5), mk(&mut ids, 9));
        p.sequences[0].markers = vec![a.clone(), b.clone()];
        p.validate().unwrap();
        let back: Project = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(back, p);
        let bad = |f: &dyn Fn(&mut Sequence)| {
            let mut q = p.clone();
            f(&mut q.sequences[0]);
            q.validate().unwrap_err()
        };
        bad(&|s| s.markers.reverse());
        // An image background must name a picture of the project (T3-02).
        bad(&|s| s.background.mode = BackgroundMode::Image);
        bad(&|s| s.background.image = Some(MediaId(Id::from_u128(0xdead))));
        bad(&|s| s.markers[0].time = Time::from_ticks(-1));
        bad(&|s| s.markers[0].name = " x".into());
        bad(&|s| s.markers[0].colour = Some("red".into()));
        bad(&|s| s.markers.push(a.clone()));
        bad(&|s| {
            s.range = Some(TimeRange {
                start: Time::from_ticks(4),
                end: Time::from_ticks(4),
            })
        });
        bad(&|s| s.loop_range = true);
        let mut q = p.clone();
        q.sequences[0].range = Some(TimeRange {
            start: Time::ZERO,
            end: Time::from_ticks(8),
        });
        q.sequences[0].loop_range = true;
        q.validate().unwrap();
    }
}
