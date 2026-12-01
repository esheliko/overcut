//! Groups (T2-01) and the classic edits (T2-03): replace, extend edit, overwrite and insert. `docs/features/timeline-ops.md`.
//!
//! Like the ripple family, each op expands into primitive steps (`SetGroup`, `SetClip`, `Delete`, `InsertClip`) applied by `apply_all`:
//! atomic, every step checked by the ordinary rules, the inverse is the combined inverse. Nothing is clamped.

use crate::apply::{add, apply_all, find_clip, find_track, scaled, sub, OpError};
use crate::op::{Edge, Inverse, Op, Placed};
use crate::ripple::{clip_ref, members, roll, set, shift_after};
use app_model::{Clip, ClipId, GroupId, MediaId, Project, Time};
use std::collections::BTreeSet;

pub(crate) fn apply_compound(p: &mut Project, op: Op) -> Result<Inverse, OpError> {
    let ops = match op {
        Op::Group { clips, group } => group_ops(p, &clips, group)?,
        Op::Ungroup { clips } => ungroup_ops(p, &clips)?,
        Op::ReplaceMedia {
            clip,
            media,
            source_in,
            links,
        } => replace(p, clip, media, source_in, links)?,
        Op::ExtendEdit {
            clip,
            edge,
            to,
            links,
        } => extend(p, clip, edge, to, links)?,
        Op::OverwriteEdit { clips } => overwrite(p, &clips)?,
        Op::InsertEdit { at, clips } => insert(p, at, &clips)?,
        Op::SetClipReverse {
            clip,
            reverse,
            links,
        } => set_reverse(p, clip, reverse, links)?,
        _ => unreachable!("only groups and the classic edits are routed here"),
    };
    apply_all(p, &ops).map_err(|e| match e {
        OpError::Batch { cause, .. } => *cause,
        other => other,
    })
}

fn all_clips(p: &Project, seq: usize) -> impl Iterator<Item = (usize, &Clip)> {
    p.sequences[seq]
        .tracks
        .iter()
        .enumerate()
        .flat_map(|(ti, t)| t.clips.iter().map(move |c| (ti, c)))
}

/// Every clip of `ids`, the members of their old groups and (on unlocked tracks) their linked partners, closed under both.
fn group_closure(p: &Project, ids: &[ClipId]) -> Result<(usize, BTreeSet<ClipId>), OpError> {
    let mut seq = None;
    let mut out = BTreeSet::new();
    for &id in ids {
        let loc = find_clip(p, id).ok_or(OpError::UnknownClip(id))?;
        if *seq.get_or_insert(loc.seq) != loc.seq {
            return Err(OpError::NotAdjacent);
        }
        out.insert(id);
    }
    let seq = seq.ok_or(OpError::OutOfRange)?;
    loop {
        let before = out.len();
        let links: BTreeSet<_> = all_clips(p, seq)
            .filter(|(_, c)| out.contains(&c.id))
            .filter_map(|(_, c)| c.link)
            .collect();
        let groups: BTreeSet<_> = all_clips(p, seq)
            .filter(|(_, c)| out.contains(&c.id))
            .filter_map(|(_, c)| c.group)
            .collect();
        let tracks = &p.sequences[seq].tracks;
        for (ti, c) in all_clips(p, seq) {
            let linked = c.link.is_some_and(|l| links.contains(&l)) && !tracks[ti].locked;
            if linked || c.group.is_some_and(|g| groups.contains(&g)) {
                out.insert(c.id);
            }
        }
        if out.len() == before {
            return Ok((seq, out));
        }
    }
}

fn group_ops(p: &Project, ids: &[ClipId], group: GroupId) -> Result<Vec<Op>, OpError> {
    let (seq, all) = group_closure(p, ids)?;
    if all.len() < 2 {
        return Err(OpError::OutOfRange);
    }
    let tracks = &p.sequences[seq].tracks;
    if let Some((ti, _)) =
        all_clips(p, seq).find(|(ti, c)| ids.contains(&c.id) && tracks[*ti].locked)
    {
        return Err(OpError::TrackLocked(tracks[ti].id));
    }
    Ok(all_clips(p, seq)
        .filter(|(_, c)| all.contains(&c.id) && c.group != Some(group))
        .map(|(_, c)| Op::SetGroup {
            clip: c.id,
            group: Some(group),
        })
        .collect())
}

fn ungroup_ops(p: &Project, ids: &[ClipId]) -> Result<Vec<Op>, OpError> {
    let (seq, _) = group_closure(p, ids)?;
    let groups: BTreeSet<GroupId> = all_clips(p, seq)
        .filter(|(_, c)| ids.contains(&c.id))
        .filter_map(|(_, c)| c.group)
        .collect();
    if groups.is_empty() {
        return Err(OpError::OutOfRange);
    }
    Ok(all_clips(p, seq)
        .filter(|(_, c)| c.group.is_some_and(|g| groups.contains(&g)))
        .map(|(_, c)| Op::SetGroup {
            clip: c.id,
            group: None,
        })
        .collect())
}

fn replace(
    p: &Project,
    clip: ClipId,
    media: MediaId,
    source_in: Option<Time>,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let to_in = source_in.unwrap_or(c.source_in);
    let shift = sub(to_in, c.source_in)?;
    let mut ops = Vec::new();
    for (ti, m) in members(p, seq, track, &c, links) {
        if m.id != c.id && m.media != c.media {
            continue;
        }
        let next = Clip {
            media,
            source_in: add(m.source_in, shift)?,
            ..m.clone()
        };
        // Delete then insert under the same id: the insert runs every clip check (kind, source inside the media, locked track).
        ops.push(Op::Delete { clip: m.id });
        ops.push(Op::InsertClip {
            track: p.sequences[seq].tracks[ti].id,
            clip: next,
        });
    }
    Ok(ops)
}

fn extend(
    p: &Project,
    clip: ClipId,
    edge: Edge,
    to: Time,
    links: bool,
) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let end = c.end().ok_or(OpError::OutOfRange)?;
    let t = &p.sequences[seq].tracks[track];
    match edge {
        Edge::Out => {
            if let Some(n) = t.clips.iter().find(|n| n.start == end && n.id != c.id) {
                return roll(p, c.id, n.id, to, links);
            }
        }
        Edge::In => {
            if let Some(n) = t
                .clips
                .iter()
                .find(|n| n.end() == Some(c.start) && n.id != c.id)
            {
                return roll(p, n.id, c.id, to, links);
            }
        }
    }
    let delta = sub(to, if edge == Edge::Out { end } else { c.start })?;
    members(p, seq, track, &c, links)
        .iter()
        .map(|(_, m)| {
            Ok(match edge {
                Edge::Out => set(m, m.start, m.source_in, add(m.duration, delta)?),
                Edge::In => set(
                    m,
                    add(m.start, delta)?,
                    add(m.source_in, scaled(delta, m.speed)?)?,
                    sub(m.duration, delta)?,
                ),
            })
        })
        .collect()
}

fn overwrite(p: &Project, placed: &[Placed]) -> Result<Vec<Op>, OpError> {
    let mut clear = Vec::new();
    let mut inserts = Vec::new();
    for pl in placed {
        let (si, ti) = find_track(p, pl.track).ok_or(OpError::UnknownTrack(pl.track))?;
        let s = pl.clip.start;
        let e = pl.clip.end().ok_or(OpError::OutOfRange)?;
        for c in &p.sequences[si].tracks[ti].clips {
            let ce = c.end().ok_or(OpError::OutOfRange)?;
            if ce <= s || c.start >= e {
                continue;
            }
            clear.push(match (c.start < s, ce > e) {
                (true, true) => return Err(OpError::Overlap { with: c.id }),
                (false, false) => Op::Delete { clip: c.id },
                (true, false) => set(c, c.start, c.source_in, sub(s, c.start)?),
                (false, true) => set(
                    c,
                    e,
                    add(c.source_in, scaled(sub(e, c.start)?, c.speed)?)?,
                    sub(ce, e)?,
                ),
            });
        }
        inserts.push(Op::InsertClip {
            track: pl.track,
            clip: pl.clip.clone(),
        });
    }
    Ok([clear, inserts].concat())
}

fn insert(p: &Project, at: Time, placed: &[Placed]) -> Result<Vec<Op>, OpError> {
    let mut seq = None;
    let mut edges: Vec<(usize, Time)> = Vec::new();
    let mut shift = Time::ZERO;
    for pl in placed {
        let (si, ti) = find_track(p, pl.track).ok_or(OpError::UnknownTrack(pl.track))?;
        if *seq.get_or_insert(si) != si || pl.clip.start != at {
            return Err(OpError::OutOfRange);
        }
        if let Some(c) = p.sequences[si].tracks[ti]
            .clips
            .iter()
            .find(|c| c.start < at && c.end().is_some_and(|ce| ce > at))
        {
            return Err(OpError::Overlap { with: c.id });
        }
        if !edges.iter().any(|(t, _)| *t == ti) {
            edges.push((ti, at));
        }
        shift = shift.max(pl.clip.duration);
    }
    let Some(seq) = seq else {
        return Err(OpError::OutOfRange);
    };
    let moves = shift_after(p, seq, &edges, shift, false, true, &[])?;
    let inserts = placed.iter().map(|pl| Op::InsertClip {
        track: pl.track,
        clip: pl.clip.clone(),
    });
    Ok(moves.into_iter().chain(inserts).collect())
}

/// `Op::SetClipReverse`: each member that changes direction is deleted and put back mirrored (the insert re-runs every clip check).
fn set_reverse(p: &Project, clip: ClipId, reverse: bool, links: bool) -> Result<Vec<Op>, OpError> {
    let (seq, track, c) = clip_ref(p, clip)?;
    let mut ops = Vec::new();
    for (ti, m) in members(p, seq, track, &c, links) {
        if m.is_freeze() {
            return Err(OpError::BadSpeed);
        }
        if m.reverse == reverse {
            continue;
        }
        let len = m.source_len().ok_or(OpError::OutOfRange)?;
        let mirrored = Time::from_ticks(
            add(m.source_in, len)?
                .ticks()
                .checked_neg()
                .ok_or(OpError::OutOfRange)?,
        );
        ops.push(Op::Delete { clip: m.id });
        ops.push(Op::InsertClip {
            track: p.sequences[seq].tracks[ti].id,
            clip: Clip {
                reverse,
                source_in: mirrored,
                ..m
            },
        });
    }
    Ok(ops)
}
