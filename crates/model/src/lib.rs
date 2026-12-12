//! # app-model
//!
//! **Owns**: the project document (`Project -> Sequence -> Track -> Clip`), media references, effects and keyframes as data,
//! markers and settings; integer-tick `Time` and `Rational` (ADR 0010); stable ids; serialization of `.overcut`
//! (versioned `project.json`, forward-compatible unknown fields) and schema migrations; JSON-Schema and TypeScript type export.
//!
//! **Does not own**: how a project is edited (that is `app-timeline`), how it is drawn (`app-render`) or decoded (`app-media`).
//!
//! **Rules**: no I/O; everything `Serialize + Deserialize`; no floats for positions in time; every format change ships a migration and a fixture test.
//!
//! Status: `time` (M1-001) and the document structs (M1-002, `docs/features/model.md`) are in; the `.overcut` container, migrations and relink fingerprints (M1-005, `docs/features/project-file.md`) are in `file`; ops and undo are `M1-003`.

pub mod anim;
pub mod audio;
pub mod curve;
pub mod effects;
pub mod file;
pub mod ids;
pub mod mask;
pub mod project;
pub mod ramp;
pub mod schema;
pub mod shape;
pub mod text;
pub mod time;
pub mod transform;

pub use anim::{AnimError, Animated, Easing, Keyframe};
pub use audio::{
    AudioFx, AudioPreset, ClipAudio, TrackDuck, VoiceEffect, VoiceFx, DEFAULT_DUCK_ATTACK,
    DEFAULT_DUCK_DB, DEFAULT_DUCK_RELEASE, MAX_DUCK_RAMP, MAX_VOLUME, MIN_DUCK_DB,
};
pub use effects::{
    BlendMode, ClipTransition, EffectInstance, LutRef, MAX_EFFECTS, MAX_EFFECT_VALUES,
};
pub use file::{
    fingerprint, fingerprint_size, open_json, save_bytes, FileError, ProjectFile,
    FINGERPRINT_WINDOW,
};
pub use ids::{
    ClipId, EffectId, GroupId, Id, IdSource, LinkId, MarkerId, MaskId, MediaId, ProjectId, SeqIds,
    SequenceId, TrackId,
};
pub use mask::{Mask, MaskShape, MAX_MASKS, MAX_POINT_RANGE, MAX_POLYGON_POINTS};
pub use project::{
    is_track_colour, marker_props_ok, track_gain_linear, track_gain_ok, Background, BackgroundMode,
    Clip, ImageFit, Marker, MarkerKind, MediaKind, MediaRef, ModelError, Project, Resolution,
    Sequence, TimeRange, Track, TrackKind, MAX_BLUR, MAX_MARKERS, MAX_MARKER_NAME, MAX_NEST_DEPTH,
    MAX_TRACK_GAIN_DB, MAX_TRACK_HEIGHT, MAX_TRACK_NAME, MIN_TRACK_GAIN_DB, MIN_TRACK_HEIGHT,
    SCHEMA_VERSION,
};
pub use ramp::{
    RampPoint, SpeedRamp, MAX_RAMP_POINTS, MAX_RAMP_SPEED, MIN_RAMP_POINTS, MIN_RAMP_SPEED,
    RAMP_AT_ONE,
};
pub use shape::{check_svg, svg_aspect, Shape, ShapeKind, ShapeStroke, MAX_SVG_BYTES};
pub use text::{
    Motion, MotionPreset, MotionUnit, TextAlign, TextBox, TextContent, TextFont, TextMotion,
    TextShadow, TextStroke, WordTime, MAX_CUE_WORDS, MAX_MOTION_TICKS, MAX_TEXT_CHARS,
    MAX_TEXT_SIZE, MIN_TEXT_SIZE,
};
pub use time::{Rational, Time, TICKS_PER_SECOND};
pub use transform::{ClipTransform, Fit, TransformError, TransformProp, TransformValues};
