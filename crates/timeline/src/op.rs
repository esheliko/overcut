//! `Op`: the only way a project changes (ADR 0006). Ops address things by id, never by index, and carry every
//! id they create (the host supplies fresh ids), so applying the same op list to the same project is deterministic.

use app_model::{
    Background, BlendMode, Clip, ClipAudio, ClipId, ClipTransform, ClipTransition, Easing,
    EffectId, EffectInstance, GroupId, Keyframe, LinkId, LutRef, Marker, MarkerId, MarkerKind,
    Mask, MaskId, MediaId, MediaRef, Rational, Resolution, Sequence, SequenceId, TextContent, Time,
    TimeRange, Track, TrackId, TransformProp,
};
use serde::{Deserialize, Deserializer, Serialize};

/// Reads a field where "absent" means leave it alone, `null` means clear it and a value means set it
/// (`Option<Option<T>>` with `#[serde(default)]`).
fn set_or_clear<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Which edge of a clip a ripple trim moves.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Edge {
    In,
    Out,
}

/// A clip to put on a track, for the classic edits (`InsertEdit`, `OverwriteEdit`, T2-03).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Placed {
    pub track: TrackId,
    pub clip: Clip,
}

/// One edit. `#[non_exhaustive]` + the `op` tag leave room for new variants (with their own inverses), not changes to these.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
#[non_exhaustive]
pub enum Op {
    /// Put a whole clip on a track. Its id must be new.
    InsertClip { track: TrackId, clip: Clip },
    /// Cut `clip` at timeline time `at` (strictly inside it). The left part keeps `clip`'s id, the right part gets `new_id`.
    Split {
        clip: ClipId,
        at: Time,
        new_id: ClipId,
        /// The link of the right part, when the clip is linked: the caller gives both pieces of a linked pair the same new link,
        /// so the pieces stay linked pairwise. Absent = the right part is alone. Ignored for a clip that is not linked.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        new_link: Option<LinkId>,
    },
    /// Move the clip's start edge to `start` (timeline time); the end edge stays. `source_in` follows.
    TrimIn { clip: ClipId, start: Time },
    /// Move the clip's end edge to `end` (timeline time); the start edge stays.
    TrimOut { clip: ClipId, end: Time },
    /// Move the clip to `track` (may be another track of the same kind) starting at `start`.
    Move {
        clip: ClipId,
        track: TrackId,
        start: Time,
    },
    /// Link the clip to others (same id) or, with `None`, let it edit alone (TL-05). Only the editing layer reads links; undoable.
    SetLink { clip: ClipId, link: Option<LinkId> },
    /// Replace a clip's transform (position, scale, rotation, anchor, crop, flip, opacity, fit; M2-003, `docs/features/clip-transform.md`).
    /// Checked like a file (`BadTransform`). One drag = many of these under one `History` key = one undo step; the inverse is the old transform.
    SetClipTransform {
        clip: ClipId,
        transform: Box<ClipTransform>,
    },
    /// Replace a clip's volume and fades (round 16, `docs/features/clip-audio.md`): volume `0..=2`, fades `>= 0` (`BadAudio` otherwise; fades longer
    /// than the clip are shortened when played). One drag = many of these under one `History` key = one undo step; the inverse is the old value.
    SetClipAudio { clip: ClipId, audio: ClipAudio },
    /// Replace what a text clip writes and its style (M3 T1-03, `docs/features/text.md`). `BadText` on a clip without text or a style out of
    /// range. Typing or a drag sends many under one `History` key (one undo step); the inverse is the old content.
    SetClipText {
        clip: ClipId,
        text: Box<TextContent>,
    },
    /// Set the one style of a subtitle track (M3 T1-05, `docs/features/subtitles.md`): the track's `subtitle_style` and the style of every cue
    /// on it (each cue keeps its words). `BadText` on a track that is not a subtitle track or a style out of range. A drag sends many under
    /// one `History` key. Inverse: the old style, then the old content of every cue whose style differed from the old track style.
    SetSubtitleStyle {
        track: TrackId,
        style: Box<TextContent>,
    },
    /// Add a keyframe to one animatable property of a clip's transform, or replace the key at the same clip-relative time (M2-004,
    /// `docs/features/keyframes.md`). Key times are `>= 0`; values are range-checked like `SetClipTransform` (`BadTransform`).
    /// Inverse: `SetKeyframe` of the key it replaced, else `DeleteKeyframe`.
    SetKeyframe {
        clip: ClipId,
        prop: TransformProp,
        key: Keyframe,
    },
    /// Move the key at `from` to the time `to` (`KeyframeOccupied` when another key is there) and, when `value` is given, give it that
    /// value. A drag is many of these under one `History` key = one undo step. Inverse: the move back with the old value.
    MoveKeyframe {
        clip: ClipId,
        prop: TransformProp,
        from: Time,
        to: Time,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        value: Option<f64>,
    },
    /// Remove the key at `t` (`NoKeyframe` when there is none). Inverse: `SetKeyframe` of that key.
    DeleteKeyframe {
        clip: ClipId,
        prop: TransformProp,
        t: Time,
    },
    /// Change the easing of the segment leaving the key at `t`. Inverse: the old easing.
    SetEasing {
        clip: ClipId,
        prop: TransformProp,
        t: Time,
        easing: Easing,
    },
    /// Put an effect on a clip's picture at position `at` of its stack (clamped to the end; M4 T1-01, `docs/features/effects.md`). The effect's
    /// id must be new on that clip, the stack holds at most `MAX_EFFECTS` (`BadEffect`). Inverse: `RemoveEffect`.
    AddEffect {
        clip: ClipId,
        at: usize,
        effect: Box<EffectInstance>,
    },
    /// Take an effect off a clip (`NoEffect` when it has none by that id). Inverse: `AddEffect` at the old position.
    RemoveEffect { clip: ClipId, effect: EffectId },
    /// Move an effect to position `to` of the stack (clamped). Inverse: the move back.
    MoveEffect {
        clip: ClipId,
        effect: EffectId,
        to: usize,
    },
    /// Replace one value of an effect: the constant and its keyframes. `value` indexes the effect's flat list, which `AddEffect` fills in full
    /// (`BadEffect` beyond it). One op covers setting a value, adding, moving or deleting a key and changing an easing; a drag sends many under
    /// one `History` key. Inverse: the old value.
    SetEffectValue {
        clip: ClipId,
        effect: EffectId,
        value: usize,
        to: app_model::Animated,
    },
    /// Switch an effect on or off without losing its values. Inverse: the old state.
    SetEffectEnabled {
        clip: ClipId,
        effect: EffectId,
        enabled: bool,
    },
    /// Set or clear (`None`) the LUT an effect reads (M4 T1-08). Inverse: the old one.
    SetEffectLut {
        clip: ClipId,
        effect: EffectId,
        lut: Option<LutRef>,
    },
    /// Set or clear (`None`) how a clip comes in over the layer below it. Inverse: the old transition.
    SetClipTransition {
        clip: ClipId,
        transition: Option<Box<ClipTransition>>,
    },
    /// Put a mask on a clip's picture at position `at` of its list (clamped to the end; M4 T2-02, `docs/features/masks.md`). The mask's id must be
    /// new on that clip, the list holds at most `MAX_MASKS` (`BadMask`). Inverse: `RemoveMask`.
    AddMask {
        clip: ClipId,
        at: usize,
        mask: Box<Mask>,
    },
    /// Take a mask off a clip (`NoMask` when it has none by that id). Inverse: `AddMask` at the old position.
    RemoveMask { clip: ClipId, mask: MaskId },
    /// Move a mask to position `to` of the list (clamped). Inverse: the move back.
    MoveMask {
        clip: ClipId,
        mask: MaskId,
        to: usize,
    },
    /// Replace a mask by an edited copy (same id): shape, corners, switches and every animated number with its keys. One op covers a drag, a
    /// keyframe change or a switch; a drag sends many under one `History` key. Inverse: the old mask.
    SetMask { clip: ClipId, mask: Box<Mask> },
    /// Set how a clip's picture combines with the layers below it (M4 T1-07). Inverse: the old mode.
    SetClipBlend { clip: ClipId, blend: BlendMode },
    /// Set or clear a clip's speed ramp (M4 T3-03, `docs/features/speed-ramps.md`): 2 to 4 ordered points (`BadRamp` otherwise, and on a freeze
    /// frame, a title or a layer). The clip's length and source window do not change. Its sound is silent while a ramp is set. Inverse: the old ramp.
    SetClipRamp {
        clip: ClipId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ramp: Option<Box<app_model::SpeedRamp>>,
    },
    /// Remove the clip.
    Delete { clip: ClipId },
    /// Set a clip's geometry exactly. Used by inverses (restore what a trim or split changed); also a valid edit.
    /// `speed`: absent = unchanged (a clip's playback speed, `docs/features/speed.md`); when given, `duration` must read a whole number of
    /// source ticks at that speed. Used by the inverse of `SetClipSpeed`.
    SetClip {
        clip: ClipId,
        start: Time,
        source_in: Time,
        duration: Time,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        speed: Option<Rational>,
    },
    /// Change a clip's playback speed (M2-008, `docs/features/speed.md`): `speed` in `MIN_SPEED..=MAX_SPEED` (`BadSpeed` otherwise). The clip
    /// keeps its start and source window, so its timeline length becomes `source length / speed`, rounded down to the whole ticks the new
    /// speed can read exactly (at most `speed.num` source ticks, under 1 ms in practice, are dropped at the end; `EmptyClip` when none are
    /// left). Without `ripple` the clip must still fit its neighbours (`Overlap`, nothing moves); with it the clips that start at or after
    /// the old end shift by the length change on the clip's own track. Atomic, one undo step.
    SetClipSpeed {
        clip: ClipId,
        speed: Rational,
        #[serde(default, skip_serializing_if = "is_false")]
        ripple: bool,
        /// `links` (H-03): the clip's linked partners on unlocked tracks get the same speed, and the ripple (with `ripple`) moves later
        /// clips with their linked partners, from each member's old end, by the clip's own length change (see `RippleTrim`). Absent =
        /// false = the old behaviour.
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Add a track to a sequence at stack position `index` (0 = bottom, `tracks.len()` = top). Its id must be new. A track that carries
    /// clips is allowed (the inverse of `RemoveTrack` restores them); the clips are checked like `InsertClip`.
    AddTrack {
        sequence: SequenceId,
        track: Track,
        index: usize,
    },
    /// Add a whole sequence at `index` in the project's list (M4 T2-03: the content of a nested clip). `index` >= 1: the first sequence stays
    /// the one the app edits and exports (`BadTrackIndex`). Every id in it must be new (`IdInUse`); its format and markers are checked
    /// (`BadFormat`) and its clips like `InsertClip`. Inverse: `RemoveSequence`.
    AddSequence {
        sequence: Box<Sequence>,
        index: usize,
    },
    /// Remove a sequence with everything in it. Refused (`SequenceInUse`) for the first sequence and while a nested clip shows it. Inverse:
    /// `AddSequence` with all of it.
    RemoveSequence { sequence: SequenceId },
    /// Remove a track and the clips on it (undo puts it all back). A locked track cannot be removed.
    RemoveTrack { track: TrackId },
    /// Move a track to stack position `index` in the order after it is lifted out (so `tracks.len() - 1` = top). Video draws bottom-to-top.
    MoveTrack { track: TrackId, index: usize },
    /// Change a track's properties; fields left out stay as they are. `height` / `colour`: a value sets, `null` resets to the default.
    /// Valid on a locked track (that is how it gets unlocked).
    SetTrackProps {
        track: TrackId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        muted: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        solo: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        locked: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "set_or_clear"
        )]
        height: Option<Option<u32>>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "set_or_clear"
        )]
        colour: Option<Option<String>>,
        /// Mixer gain in dB (M3 AU-02, `docs/features/mixer.md`), `MIN_TRACK_GAIN_DB..=MAX_TRACK_GAIN_DB`; `BadTrack` otherwise. A fader
        /// drag sends many under one `History` key = one undo step. Inverse: the old gain.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gain_db: Option<f32>,
        /// Music ducking (M3 T2-02, `docs/features/mixer.md`): a value marks the track as music with that depth and ramps (`BadTrack` when out
        /// of range or not an audio track), `null` makes it a plain track again. Inverse: the old setting.
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "set_or_clear"
        )]
        duck: Option<Option<app_model::TrackDuck>>,
        /// The track's sound preset (M3 T2-03, `docs/features/mixer.md`): a value sets it (`BadTrack` when the amount is out of `0..=1` or
        /// not an audio track), `null` clears it. A slider drag sends many under one `History` key. Inverse: the old setting.
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "set_or_clear"
        )]
        fx: Option<Option<app_model::AudioFx>>,
    },
    /// Add a marker or chapter to a sequence (TL-07, M2-007, `docs/features/markers.md`). The marker's id must be new; time `>= 0`; name and
    /// colour as `marker_props_ok`; at most `MAX_MARKERS`. Inverse: `DeleteMarker`.
    AddMarker {
        sequence: SequenceId,
        marker: Marker,
    },
    /// Move a marker to `time` (`>= 0`). A drag is many of these under one `History` key = one undo step. Inverse: the move back.
    MoveMarker { marker: MarkerId, time: Time },
    /// Patch a marker's name, kind and colour; fields left out stay (`colour`: a value sets it, `null` resets it). Inverse: the old values.
    SetMarkerProps {
        marker: MarkerId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<MarkerKind>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "set_or_clear"
        )]
        colour: Option<Option<String>>,
    },
    /// Remove a marker. Inverse: `AddMarker` of it.
    DeleteMarker { marker: MarkerId },
    /// Set the sequence's in/out range and whether playback loops over it; `range: null` clears the range (and `looping` must then be
    /// false, else `BadRange`). The range needs `0 <= start < end`. Inverse: the old range and flag.
    SetRange {
        sequence: SequenceId,
        range: Option<TimeRange>,
        #[serde(default, skip_serializing_if = "is_false")]
        looping: bool,
    },
    /// Set the sequence's background (TL-19): what shows where no clip covers the canvas (`black`, a flat `colour`, or the picture `blur`red).
    /// `BadBackground` when `blur` is above 100. Inverse: the old background.
    SetBackground {
        sequence: SequenceId,
        background: Background,
    },
    /// Set where a media file is found and its content fingerprint (`b3-64k:...`, `docs/features/project-file.md`).
    /// Used by import (record the fingerprint) and relink (the file moved); clips are untouched.
    SetMedia {
        media: MediaId,
        uri: String,
        hash: Option<String>,
    },
    /// Replace a media item's tags (the media bin's labels, `docs/features/media-bin.md`). Tags are trimmed, non-empty, unique, at most
    /// `MAX_TAGS` of at most `MAX_TAG_LEN` characters each, else `BadTags`. Undoable; clips are untouched.
    SetMediaTags { media: MediaId, tags: Vec<String> },
    /// Add a source file to the project's media list (import). Its id must be new; clips are untouched. `index`: where in the list
    /// (clamped to the end); absent = append. The inverse of `RemoveMedia` sets it so undo restores the bin order.
    AddMedia {
        media: MediaRef,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        index: Option<usize>,
    },
    /// Remove a media entry that no clip uses (the inverse of `AddMedia`).
    RemoveMedia { media: MediaId },
    /// Set a sequence's frame rate and size (the first import adopts its clip's; also a valid edit).
    SetSequenceFormat {
        sequence: SequenceId,
        frame_rate: Rational,
        resolution: Resolution,
    },
    /// The project canvas (PM-01): frame rate and size as the user chose them, and whether each is now fixed (`true`) or follows the
    /// first picture imported (`false`, "match first clip"). Undoable; clips are untouched (times are ticks, frame rate only changes sampling).
    SetCanvas {
        sequence: SequenceId,
        frame_rate: Rational,
        resolution: Resolution,
        size_fixed: bool,
        rate_fixed: bool,
    },
    /// Ripple trim (TL-04): move one `edge` of `clip` by `delta` timeline ticks (positive = the edge moves later) and shift everything that
    /// starts at or after the clip's old end by the length change, so no gap opens or closes around it. `In` keeps the clip's start and moves
    /// its `source_in`; `Out` keeps its start and changes its length. `all_tracks`: also shift the clips after that point on every other
    /// unlocked track of the sequence (sync); otherwise only the clip's own track.
    /// `links` (H-01): the clip's linked partners on unlocked tracks get the same trim and their tracks ripple too, and every clip that
    /// shifts takes its linked partners along (wherever they are), so no linked picture and sound drift apart. Absent = false = the
    /// pre-H-01 behaviour (links not read), so older journals replay unchanged.
    RippleTrim {
        clip: ClipId,
        edge: Edge,
        delta: Time,
        #[serde(default, skip_serializing_if = "is_false")]
        all_tracks: bool,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Delete `clip` and close the hole: clips that start at or after its end move earlier by its length (see `RippleTrim` for `all_tracks`).
    /// `links`: also delete its linked partners on unlocked tracks and close their holes by the same length, shifted clips taking their
    /// partners along (see `RippleTrim`).
    RippleDelete {
        clip: ClipId,
        #[serde(default, skip_serializing_if = "is_false")]
        all_tracks: bool,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Close the empty gap on `track` that contains time `at` (between two clips, or between 0 and the first clip): everything after it
    /// moves earlier by the gap length. `NotInGap` when `at` is on a clip or after the last one.
    /// `links`: every clip that moves takes its linked partners along (see `RippleTrim`).
    CloseGap {
        track: TrackId,
        at: Time,
        #[serde(default, skip_serializing_if = "is_false")]
        all_tracks: bool,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Roll: move the cut between two touching clips of one track (`left` ends where `right` starts) to `to`; total length is unchanged.
    /// `links` (H-02): every clip whose start moves takes its linked partners' starts along (and every clip whose end moves, its
    /// partners' ends), and a touching neighbour of such a partner gives or takes the difference, so no picture leaves its sound. See
    /// timeline-ops.md "Linked roll and slide". Absent = false = the old behaviour.
    Roll {
        left: ClipId,
        right: ClipId,
        to: Time,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Slip: show a different part of the source through the same window. `source_in` moves by `delta` source ticks; start and length stay.
    Slip { clip: ClipId, delta: Time },
    /// Slide: move `clip` by `delta` timeline ticks; a neighbour that touches it gives or takes the difference at its adjacent edge, so the
    /// total length of the three clips is unchanged. A neighbour that does not touch is left alone (and must not be overrun).
    /// `links` (H-02): the clip's linked partners slide with it, and the neighbours whose edge moves take their partners' edges along
    /// (as in a linked `Roll`).
    Slide {
        clip: ClipId,
        delta: Time,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Reorder (drag a clip over its neighbours, H-04): on each track of `clips`, the selected clips (one run, no other clip between them,
    /// else `NotAdjacent`) jump over the next `n` clips (`n` > 0, later) or the previous `-n` (`n` < 0); the jumped clips settle, packed in
    /// their order, on the side the selection left. `OutOfRange` when a track has fewer than `|n|` neighbours on that side or `n` is 0.
    /// `links`: every clip that moves takes its linked partners (on unlocked tracks, not moved themselves) along by the same amount, so a
    /// jumped picture keeps its sound; a partner that would land on another clip refuses the whole op. Absent = false.
    Reorder {
        clips: Vec<ClipId>,
        n: i64,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Detach audio (T2-02): the picture `clip` (on a video track) and its linked sounds (clips with its link on audio tracks) stop being
    /// linked: the sound is its own clip at the same time, the picture never plays sound (so nothing doubles). A picture with no linked
    /// sound left gets a new sound clip `sound` (fresh id) of the same media and timing on the audio track `track` (`NoSound` when either
    /// is missing). Inverse: the links back, or the new clip deleted.
    DetachAudio {
        clip: ClipId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sound: Option<ClipId>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        track: Option<TrackId>,
    },
    /// Attach audio (T2-02): link the picture `picture` (video track) and the sound `sound` (audio track) with the new `link`. Both must
    /// show the same media at the same speed and line up (the same source tick at the same timeline tick), else `NotInSync`; the caller
    /// moves the sound into line first when it is not. Inverse: the old links.
    AttachAudio {
        picture: ClipId,
        sound: ClipId,
        link: LinkId,
    },
    /// Several ops applied in order as ONE edit and ONE undo step (T2-01): all or none (a failing step undoes the earlier ones; the error
    /// is that step's). May nest. Inverse: the combined inverse. What the editor sends wherever one gesture makes several edits.
    Batch { ops: Vec<Op> },
    /// Put one clip in a group (`Some`) or take it out (`None`). The primitive behind `Group`/`Ungroup` and their inverses.
    SetGroup {
        clip: ClipId,
        group: Option<GroupId>,
    },
    /// Group (T2-01): `clips` (at least two, one sequence, unlocked tracks), their linked partners on unlocked tracks and the other
    /// members of any group they were in all get `group`, so a picture is never grouped without its sound. `NotAdjacent` when the
    /// clips are in different sequences, `OutOfRange` with fewer than two. Inverse: the old groups.
    Group { clips: Vec<ClipId>, group: GroupId },
    /// Ungroup: every clip that shares a group with one of `clips` leaves it (the whole group dissolves; links stay). Inverse: the old groups.
    Ungroup { clips: Vec<ClipId> },
    /// Replace (T2-03): `clip` shows `media` from `source_in` (absent = the clip's own `source_in`) keeping its start, length, speed,
    /// transform, audio, link and group. Checked like an inserted clip (`KindMismatch`, `BeyondMedia`). `links`: its linked partners on
    /// unlocked tracks that show the same media switch too (the same source shift), so a picture's sound follows. Inverse: the old clips.
    ReplaceMedia {
        clip: ClipId,
        media: MediaId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source_in: Option<Time>,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Extend edit (T2-03): move `clip`'s `edge` to timeline time `to`. When a clip touches that edge on the same track the cut rolls
    /// (a `Roll`, the neighbour gives or takes); otherwise the clip is trimmed. `links`: linked partners follow (a linked roll, or the
    /// same trim on each partner on an unlocked track). Refused like a roll or trim (`Overlap`, `BeyondMedia`, `EmptyClip`).
    ExtendEdit {
        clip: ClipId,
        edge: Edge,
        to: Time,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
    /// Overwrite (T2-03): put each clip on its track; whatever was under it there is cut away (deleted when covered, trimmed when it
    /// sticks out on one side). A clip that sticks out on both sides is refused (`Overlap`): the caller splits it first in the same
    /// `Batch`. Other tracks are untouched. Inverse: the old clips back.
    OverwriteEdit { clips: Vec<Placed> },
    /// Insert (T2-03): every clip must start at `at`. On each of their tracks, clips that start at or after `at` move later by the longest
    /// placed clip, taking their linked partners on unlocked tracks along (so a picture keeps its sound), then the clips go in. A clip
    /// that runs over `at` on one of those tracks is refused (`Overlap`): the caller splits it first in the same `Batch`.
    InsertEdit { at: Time, clips: Vec<Placed> },
    /// Reverse (T2-04, `docs/features/speed.md`): `clip` plays backwards (`reverse: true`) or forwards again. It keeps its place, length,
    /// speed and the source range it reads; only the stored window is mirrored (`source_in` becomes `-(source_in + duration * speed)`).
    /// `links`: its linked partners on unlocked tracks flip too (a reversed clip is silent). A freeze frame is refused (`BadSpeed`); a
    /// member already in that direction is left alone. Inverse: the old clips.
    SetClipReverse {
        clip: ClipId,
        reverse: bool,
        #[serde(default, skip_serializing_if = "is_false")]
        links: bool,
    },
}

/// Ops that undo an applied op, in the order they must be applied.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Inverse(pub Vec<Op>);
