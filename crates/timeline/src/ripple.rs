//! Ripple, gap close, roll, slip and slide (TL-04, `docs/features/timeline-ops.md`).
//!
//! Each is one `Op` that expands into a list of primitive `SetClip` / `Delete` steps applied by `apply_all`, so it is atomic, every
//! step is checked by the same rules as a hand-written edit (no overlap, source limits, locked tracks, integer ticks), and its inverse
//! is the combined inverse of the steps. Nothing is ever clamped or rounded: a edit that cannot fit is refused and changes nothing.

use crate::apply::{add, apply_all, find_clip, find_track, scaled, sub, OpError};
use crate::op::{Edge, Inverse, Op};
use app_model::{Clip, ClipId, LinkId, Project, Rational, Time, TrackId};
use std::collections::BTreeSet;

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
        Op::Roll { left, right, to } => roll(p, left, right, to)?,
        Op::Slip { clip, delta } => slip(p, clip, delta)?,
        Op::Slide { clip, delta } => slide(p, clip, delta)?,
        Op::SetClipSpeed {
            clip,
            speed,
            ripple,
        } => set_speed(p, clip, speed, ripple)?,
        _ => unreachable!("only the compound ops are routed here"),
    };
    // Report the step's own error, not "batch step 3 failed".
    apply_all(p, &ops).map_err(|e| match e {
        OpError::Batch { cause, .. } => *cause,
        other => other,
    })
}

fn set(c: &Clip, start: Time, source_in: Time, duration: Time) -> Op {
    Op::SetClip {
        clip: c.id,
        start,
        source_in,
        duration,
        speed: None,
    }
}

fn clip_ref(p: &Project, id: ClipId) -> Result<(usize, usize, Clip), OpError> {
    let loc = find_clip(p, id).ok_or(OpError::UnknownClip(id))?;
    let c = p.sequences[loc.seq].tracks[loc.track].clips[loc.clip].clone();
    Ok((loc.seq, loc.track, c))
}

/// The clip and (with `links`) its linked partners on unlocked tracks of its sequence: the clips one linked edit changes together.
/// Each entry is `(track index, clip)`; the clip itself comes first.
fn members(p: &Project, seq: usize, track: usize, c: &Clip, links: bool) -> Vec<(usize, Clip)> {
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
fn shift_after(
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
                add(m.source_in, scaled(delta, m.speed)?)?,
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

fn roll(p: &Project, left: ClipId, right: ClipId, to: Time) -> Result<Vec<Op>, OpError> {
    let (lseq, lt, l) = clip_ref(p, left)?;
    let (rseq, rt, r) = clip_ref(p, right)?;
    let cut = l.end().ok_or(OpError::OutOfRange)?;
    if (lseq, lt) != (rseq, rt) || left == right || cut != r.start {
        return Err(OpError::NotAdjacent);
    }
    let new_left = set(&l, l.start, l.source_in, sub(to, l.start)?);
    let r_end = r.end().ok_or(OpError::OutOfRange)?;
    let new_right = set(
        &r,
        to,
        add(r.source_in, scaled(sub(to, r.start)?, r.speed)?)?,
        sub(r_end, to)?,
    );
    // The cut moving later: free the room on the right first; earlier: free the room on the left first.
    Ok(if to > cut {
        vec![new_right, new_left]
    } else {
        vec![new_left, new_right]
    })
}

fn slip(p: &Project, clip: ClipId, delta: Time) -> Result<Vec<Op>, OpError> {
    let (_, _, c) = clip_ref(p, clip)?;
    Ok(vec![set(&c, c.start, add(c.source_in, delta)?, c.duration)])
}

fn slide(p: &Project, clip: ClipId, delta: Time) -> Result<Vec<Op>, OpError> {
    let loc = find_clip(p, clip).ok_or(OpError::UnknownClip(clip))?;
    let clips = &p.sequences[loc.seq].tracks[loc.track].clips;
    let c = &clips[loc.clip];
    let end = c.end().ok_or(OpError::OutOfRange)?;
    let prev = loc.clip.checked_sub(1).map(|i| &clips[i]);
    let next = clips.get(loc.clip + 1);

    let moved = set(c, add(c.start, delta)?, c.source_in, c.duration);
    // The previous clip's out edge follows the clip's start; the next clip's in edge follows its end.
    let prev_op = match prev {
        Some(pc) if pc.end() == Some(c.start) => {
            Some(set(pc, pc.start, pc.source_in, add(pc.duration, delta)?))
        }
        _ => None,
    };
    let next_op = match next {
        Some(nc) if nc.start == end => Some(set(
            nc,
            add(nc.start, delta)?,
            add(nc.source_in, scaled(delta, nc.speed)?)?,
            sub(nc.duration, delta)?,
        )),
        _ => None,
    };
    // Moving later: the next clip steps aside first, the previous one grows last. Moving earlier: the mirror image.
    let mut ops = Vec::new();
    if delta > Time::ZERO {
        ops.extend(next_op);
        ops.push(moved);
        ops.extend(prev_op);
    } else {
        ops.extend(prev_op);
        ops.push(moved);
        ops.extend(next_op);
    }
    Ok(ops)
}

/// Slowest and fastest clip speed the editor offers (`docs/features/speed.md`).
pub const MIN_SPEED: Rational = Rational { num: 1, den: 4 };
pub const MAX_SPEED: Rational = Rational { num: 4, den: 1 };

/// `Op::SetClipSpeed`: keep the start and the source window, change the length to `source length / speed`.
fn set_speed(p: &Project, clip: ClipId, speed: Rational, ripple: bool) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let speed = Rational::new(speed.num, speed.den).ok_or(OpError::BadSpeed)?;
    let (lo, hi) = (i128::from(MIN_SPEED.den), i128::from(MAX_SPEED.num));
    // speed in [1/4, 4]: num * 4 >= den and num <= 4 * den.
    let (n, d) = (i128::from(speed.num), i128::from(speed.den));
    if n <= 0 || n * lo < d || n > hi * d {
        return Err(OpError::BadSpeed);
    }
    let old_end = c.end().ok_or(OpError::OutOfRange)?;
    let source_len = i128::from(scaled(c.duration, c.speed)?.ticks());
    // A length `k * d` ticks reads exactly `k * n` source ticks: take the most whole steps that fit the source window.
    let steps = source_len / n;
    let new_len = i64::try_from(steps * d).map_err(|_| OpError::OutOfRange)?;
    let new_len = Time::from_ticks(new_len);
    let shift = sub(new_len, c.duration)?;
    let resized = Op::SetClip {
        clip,
        start: c.start,
        source_in: c.source_in,
        duration: new_len,
        speed: Some(speed),
    };
    if !ripple {
        return Ok(vec![resized]);
    }
    let moves = shift_after(p, seq, &[(track, old_end)], shift, false, false, &[])?;
    Ok(if shift > Time::ZERO {
        [moves, vec![resized]].concat()
    } else {
        [vec![resized], moves].concat()
    })
}
