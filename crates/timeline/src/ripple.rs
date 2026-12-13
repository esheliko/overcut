//! Ripple, gap close, roll, slip and slide (TL-04, `docs/features/timeline-ops.md`).
//!
//! Each is one `Op` that expands into a list of primitive `SetClip` / `Delete` steps applied by `apply_all`, so it is atomic, every
//! step is checked by the same rules as a hand-written edit (no overlap, source limits, locked tracks, integer ticks), and its inverse
//! is the combined inverse of the steps. Nothing is ever clamped or rounded: a edit that cannot fit is refused and changes nothing.

use crate::apply::{add, apply_all, find_clip, find_track, scaled, sub, OpError};
use crate::op::{Edge, Inverse, Op};
use app_model::{Clip, ClipId, LinkId, Project, Rational, Time, TrackId};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) fn apply_compound(p: &mut Project, op: Op) -> Result<Inverse, OpError> {
    let ops = match op {
        Op::RippleTrim {
            clip,
            edge,
            delta,
            all_tracks,
            links,
        } => ripple_trim(p, clip, edge, delta, all_tracks, links)?,
        Op::RippleDelete {
            clip,
            all_tracks,
            links,
        } => ripple_delete(p, clip, all_tracks, links)?,
        Op::CloseGap {
            track,
            at,
            all_tracks,
            links,
        } => close_gap(p, track, at, all_tracks, links)?,
        Op::Roll {
            left,
            right,
            to,
            links,
        } => roll(p, left, right, to, links)?,
        Op::Slip { clip, delta } => slip(p, clip, delta)?,
        Op::Slide { clip, delta, links } => slide(p, clip, delta, links)?,
        Op::SetClipSpeed {
            clip,
            speed,
            ripple,
            links,
        } => set_speed(p, clip, speed, ripple, links)?,
        _ => unreachable!("only the compound ops are routed here"),
    };
    // Report the step's own error, not "batch step 3 failed".
    apply_all(p, &ops).map_err(|e| match e {
        OpError::Batch { cause, .. } => *cause,
        other => other,
    })
}

pub(crate) fn set(c: &Clip, start: Time, source_in: Time, duration: Time) -> Op {
    Op::SetClip {
        clip: c.id,
        start,
        source_in,
        duration,
        speed: None,
    }
}

pub(crate) fn clip_ref(p: &Project, id: ClipId) -> Result<(usize, usize, Clip), OpError> {
    let loc = find_clip(p, id).ok_or(OpError::UnknownClip(id))?;
    let c = p.sequences[loc.seq].tracks[loc.track].clips[loc.clip].clone();
    Ok((loc.seq, loc.track, c))
}

/// The clip and (with `links`) its linked partners on unlocked tracks of its sequence: the clips one linked edit changes together.
/// Each entry is `(track index, clip)`; the clip itself comes first.
pub(crate) fn members(
    p: &Project,
    seq: usize,
    track: usize,
    c: &Clip,
    links: bool,
) -> Vec<(usize, Clip)> {
    let mut out = vec![(track, c.clone())];
    if let (true, Some(link)) = (links, c.link) {
        for (ti, t) in p.sequences[seq].tracks.iter().enumerate() {
            if t.locked {
                continue;
            }
            out.extend(
                t.clips
                    .iter()
                    .filter(|o| o.link == Some(link) && o.id != c.id)
                    .map(|o| (ti, o.clone())),
            );
        }
    }
    out
}

/// `SetClip` steps that move clips by `shift` ticks. What moves: on each track of `edges` (`(track, from)`), every clip starting at or
/// after its `from`; with `all_tracks`, the same on every other unlocked track of the sequence from the first edge's `from`; with
/// `links`, also every linked partner (on an unlocked track) of a clip that moves, so a linked picture and sound never drift apart
/// (H-01). Clips in `edited` (the clips the op itself trims or deletes) never move. Clips that start before `from` stay, even when they
/// run past it. Ordered so that no step lands on a neighbour that has not moved yet: per track, earliest first when moving earlier,
/// latest first when moving later.
pub(crate) fn shift_after(
    p: &Project,
    seq: usize,
    edges: &[(usize, Time)],
    shift: Time,
    all_tracks: bool,
    links: bool,
    edited: &[ClipId],
) -> Result<Vec<Op>, OpError> {
    let mut ops = Vec::new();
    if shift == Time::ZERO {
        return Ok(ops);
    }
    let tracks = &p.sequences[seq].tracks;
    // (track, index in track): BTreeSet keeps each track's clips in time order.
    let mut moving: BTreeSet<(usize, usize)> = BTreeSet::new();
    for (ti, t) in tracks.iter().enumerate() {
        let from = match edges.iter().find(|(et, _)| *et == ti) {
            Some(&(_, from)) => from,
            None if all_tracks && !t.locked => match edges.first() {
                Some(&(_, from)) => from,
                None => continue,
            },
            None => continue,
        };
        for (ci, c) in t.clips.iter().enumerate() {
            if c.start >= from && !edited.contains(&c.id) {
                moving.insert((ti, ci));
            }
        }
    }
    if links {
        let carried: BTreeSet<LinkId> = moving
            .iter()
            .filter_map(|&(ti, ci)| tracks[ti].clips[ci].link)
            .collect();
        for (ti, t) in tracks.iter().enumerate().filter(|(_, t)| !t.locked) {
            for (ci, c) in t.clips.iter().enumerate() {
                if c.link.is_some_and(|l| carried.contains(&l)) && !edited.contains(&c.id) {
                    moving.insert((ti, ci));
                }
            }
        }
    }
    for (ti, t) in tracks.iter().enumerate() {
        let mut track_ops = Vec::new();
        for &(_, ci) in moving.range((ti, 0)..(ti + 1, 0)) {
            let c = &t.clips[ci];
            track_ops.push(set(c, add(c.start, shift)?, c.source_in, c.duration));
        }
        if shift > Time::ZERO {
            track_ops.reverse();
        }
        ops.extend(track_ops);
    }
    Ok(ops)
}

fn neg(t: Time) -> Result<Time, OpError> {
    sub(Time::ZERO, t)
}

fn ripple_trim(
    p: &Project,
    clip: ClipId,
    edge: Edge,
    delta: Time,
    all_tracks: bool,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let group = members(p, seq, track, &c, links);
    // `shift`: how far later (positive) everything after the clip moves = the change in the clip's length (the same for every member).
    let shift = match edge {
        Edge::Out => delta,
        Edge::In => neg(delta)?,
    };
    let mut trimmed = Vec::with_capacity(group.len());
    let mut edges = Vec::with_capacity(group.len());
    for (ti, m) in &group {
        trimmed.push(match edge {
            Edge::Out => set(m, m.start, m.source_in, add(m.duration, delta)?),
            Edge::In => set(
                m,
                m.start,
                if crate::apply::timeless(p, m) {
                    m.source_in // a picture or a title: no source time to move (audit 4, M2)
                } else {
                    add(m.source_in, scaled(delta, m.speed)?)?
                },
                sub(m.duration, delta)?,
            ),
        });
        edges.push((*ti, m.end().ok_or(OpError::OutOfRange)?));
    }
    let ids: Vec<ClipId> = group.iter().map(|(_, m)| m.id).collect();
    let moves = shift_after(p, seq, &edges, shift, all_tracks, links, &ids)?;
    // Growing: make room first. Shrinking: trim first, then close up.
    Ok(if shift > Time::ZERO {
        [moves, trimmed].concat()
    } else {
        [trimmed, moves].concat()
    })
}

fn ripple_delete(
    p: &Project,
    clip: ClipId,
    all_tracks: bool,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let group = members(p, seq, track, &c, links);
    let mut ops = Vec::with_capacity(group.len());
    let mut edges = Vec::with_capacity(group.len());
    for (ti, m) in &group {
        ops.push(Op::Delete { clip: m.id });
        edges.push((*ti, m.end().ok_or(OpError::OutOfRange)?));
    }
    let ids: Vec<ClipId> = group.iter().map(|(_, m)| m.id).collect();
    // Every track closes up by the clip's own length, so whatever follows its partners stays in step with what follows it.
    ops.extend(shift_after(
        p,
        seq,
        &edges,
        neg(c.duration)?,
        all_tracks,
        links,
        &ids,
    )?);
    Ok(ops)
}

fn close_gap(
    p: &Project,
    track: TrackId,
    at: Time,
    all_tracks: bool,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let (seq, ti) = find_track(p, track).ok_or(OpError::UnknownTrack(track))?;
    let t = &p.sequences[seq].tracks[ti];
    // The gap runs from the end of the last clip that ends at or before `at` (or from 0) to the first clip that starts after it.
    let mut gap_start = Time::ZERO;
    for c in &t.clips {
        let end = c.end().ok_or(OpError::OutOfRange)?;
        if c.start <= at && at < end {
            return Err(OpError::NotInGap);
        }
        if end <= at {
            gap_start = end;
        }
    }
    let next = t
        .clips
        .iter()
        .find(|c| c.start > at)
        .ok_or(OpError::NotInGap)?;
    let len = sub(next.start, gap_start)?;
    // `at` is in the gap and `next` starts after it, so the gap is never empty; a locked track is refused by its own steps.
    shift_after(
        p,
        seq,
        &[(ti, next.start)],
        neg(len)?,
        all_tracks,
        links,
        &[],
    )
}

pub(crate) fn roll(
    p: &Project,
    left: ClipId,
    right: ClipId,
    to: Time,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let l_loc = find_clip(p, left).ok_or(OpError::UnknownClip(left))?;
    let r_loc = find_clip(p, right).ok_or(OpError::UnknownClip(right))?;
    let l = &p.sequences[l_loc.seq].tracks[l_loc.track].clips[l_loc.clip];
    let r = &p.sequences[r_loc.seq].tracks[r_loc.track].clips[r_loc.clip];
    let cut = l.end().ok_or(OpError::OutOfRange)?;
    if (l_loc.seq, l_loc.track) != (r_loc.seq, r_loc.track) || left == right || cut != r.start {
        return Err(OpError::NotAdjacent);
    }
    let d = sub(to, cut)?;
    edge_moves(
        p,
        l_loc.seq,
        &[
            ((l_loc.track, l_loc.clip), Part::End),
            ((r_loc.track, r_loc.clip), Part::Start),
        ],
        d,
        links,
    )
}

fn slip(p: &Project, clip: ClipId, delta: Time) -> Result<Vec<Op>, OpError> {
    let (_, _, c) = clip_ref(p, clip)?;
    Ok(vec![set(&c, c.start, add(c.source_in, delta)?, c.duration)])
}

fn slide(p: &Project, clip: ClipId, delta: Time, links: bool) -> Result<Vec<Op>, OpError> {
    let loc = find_clip(p, clip).ok_or(OpError::UnknownClip(clip))?;
    edge_moves(
        p,
        loc.seq,
        &[((loc.track, loc.clip), Part::Whole)],
        delta,
        links,
    )
}

/// What a roll or slide moves of one clip by `d`: its start edge (the source follows, the end stays), its end edge, or the whole clip.
#[derive(Clone, Copy, PartialEq)]
enum Part {
    Start,
    End,
    Whole,
}

/// The `SetClip` steps of a roll or slide by `d` ticks, from the seed clips (`(track, index in track)` of the sequence `seq`).
///
/// A clip whose start edge moves (`Start`) or that moves whole gives the touching clip before it its end edge (`End`), and one whose end
/// edge moves (or that moves whole) gives the touching clip after it its start edge (`Start`): the neighbour gives or takes the
/// difference, as in a plain roll or slide. With `links` (H-02), every clip that gets a part passes the same part to its linked partners
/// on unlocked tracks, which pass it on in turn, so no clip's start moves without its partners' starts (a picture never leaves its
/// sound). A whole move wins over edge moves; a clip that gets both edges shifts with its source. Without `links` this is exactly the
/// old roll (left end, right start) and slide (prev end, clip, next start), in the same step order. Per track, steps run latest first
/// when `d > 0` and earliest first otherwise, so no step lands on a neighbour that has not moved yet; anything that still collides
/// (a non-touching neighbour, the start of the track) refuses the whole op.
fn edge_moves(
    p: &Project,
    seq: usize,
    seeds: &[((usize, usize), Part)],
    d: Time,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let tracks = &p.sequences[seq].tracks;
    // (start, end, whole) per touched clip; BTreeMap keeps each track's clips in time order.
    let mut parts: BTreeMap<(usize, usize), (bool, bool, bool)> = BTreeMap::new();
    let mut todo: Vec<((usize, usize), Part)> = seeds.to_vec();
    while let Some(((ti, ci), part)) = todo.pop() {
        let f = parts.entry((ti, ci)).or_default();
        let fresh = match part {
            _ if f.2 => false,
            Part::Whole => {
                *f = (false, false, true);
                true
            }
            Part::Start => !std::mem::replace(&mut f.0, true),
            Part::End => !std::mem::replace(&mut f.1, true),
        };
        if !fresh {
            continue;
        }
        let clips = &tracks[ti].clips;
        let c = &clips[ci];
        if part != Part::End && ci > 0 && clips[ci - 1].end() == Some(c.start) {
            todo.push(((ti, ci - 1), Part::End));
        }
        if part != Part::Start && clips.get(ci + 1).is_some_and(|n| c.end() == Some(n.start)) {
            todo.push(((ti, ci + 1), Part::Start));
        }
        if let (true, Some(link)) = (links, c.link) {
            for (pt, t) in tracks.iter().enumerate().filter(|(_, t)| !t.locked) {
                for (pc, o) in t.clips.iter().enumerate() {
                    if o.link == Some(link) && (pt, pc) != (ti, ci) {
                        todo.push(((pt, pc), part));
                    }
                }
            }
        }
    }
    let mut ops = Vec::with_capacity(parts.len());
    for (ti, t) in tracks.iter().enumerate() {
        let mut track_ops = Vec::new();
        for (&(_, ci), &(start, end, whole)) in parts.range((ti, 0)..(ti + 1, 0)) {
            let c = &t.clips[ci];
            let src = || -> Result<Time, OpError> { add(c.source_in, scaled(d, c.speed)?) };
            track_ops.push(match (start, end, whole) {
                (_, _, true) => set(c, add(c.start, d)?, c.source_in, c.duration),
                (true, true, _) => set(c, add(c.start, d)?, src()?, c.duration),
                (true, false, _) => set(c, add(c.start, d)?, src()?, sub(c.duration, d)?),
                _ => set(c, c.start, c.source_in, add(c.duration, d)?),
            });
        }
        if d > Time::ZERO {
            track_ops.reverse();
        }
        ops.extend(track_ops);
    }
    Ok(ops)
}

/// Slowest and fastest clip speed the editor offers (`docs/features/speed.md`).
pub const MIN_SPEED: Rational = Rational { num: 1, den: 4 };
pub const MAX_SPEED: Rational = Rational { num: 4, den: 1 };

/// `Op::SetClipSpeed`: keep the start and the source window, change the length to `source length / speed`.
/// With `links` (H-03) its linked partners on unlocked tracks get the same speed, and the ripple moves the clips after each member's old end
/// by the clip's own length change, taking their linked partners along (as a linked `RippleTrim` does).
fn set_speed(
    p: &Project,
    clip: ClipId,
    speed: Rational,
    ripple: bool,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let speed = Rational::new(speed.num, speed.den).ok_or(OpError::BadSpeed)?;
    let (lo, hi) = (i128::from(MIN_SPEED.den), i128::from(MAX_SPEED.num));
    // speed in [1/4, 4]: num * 4 >= den and num <= 4 * den.
    let (n, d) = (i128::from(speed.num), i128::from(speed.den));
    if n <= 0 || n * lo < d || n > hi * d {
        return Err(OpError::BadSpeed);
    }
    let group = members(p, seq, track, &c, links);
    let mut resized = Vec::with_capacity(group.len());
    let mut edges = Vec::with_capacity(group.len());
    let mut shift = Time::ZERO;
    for (k, (ti, m)) in group.iter().enumerate() {
        let source_len = i128::from(scaled(m.duration, m.speed)?.ticks());
        // A length `k * d` ticks reads exactly `k * n` source ticks: take the most whole steps that fit the source window.
        let new_len = i64::try_from((source_len / n) * d).map_err(|_| OpError::OutOfRange)?;
        let new_len = Time::from_ticks(new_len);
        if k == 0 {
            shift = sub(new_len, m.duration)?;
        }
        resized.push(Op::SetClip {
            clip: m.id,
            start: m.start,
            source_in: m.source_in,
            duration: new_len,
            speed: Some(speed),
        });
        edges.push((*ti, m.end().ok_or(OpError::OutOfRange)?));
    }
    if !ripple {
        return Ok(resized);
    }
    let ids: Vec<ClipId> = group.iter().map(|(_, m)| m.id).collect();
    let moves = shift_after(p, seq, &edges, shift, false, links, &ids)?;
    Ok(if shift > Time::ZERO {
        [moves, resized].concat()
    } else {
        [resized, moves].concat()
    })
}
