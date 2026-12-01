//! Reorder (H-04), detach and attach audio (T2-02), `docs/features/timeline-ops.md`.
//!
//! Like the ripple family, each op expands into primitive steps (`Move`, `SetLink`, `InsertClip`) applied by `apply_all`: atomic, every
//! step checked by the ordinary rules, the inverse is the combined inverse. Nothing is clamped: an edit that does not fit is refused.

use crate::apply::{add, apply_all, find_clip, scaled, sub, OpError};
use crate::op::{Inverse, Op};
use app_model::{Clip, ClipId, LinkId, Project, Time, TrackId, TrackKind};
use std::collections::BTreeMap;

pub(crate) fn apply_compound(p: &mut Project, op: Op) -> Result<Inverse, OpError> {
    let ops = match op {
        Op::Reorder { clips, n, links } => reorder(p, &clips, n, links)?,
        Op::DetachAudio { clip, sound, track } => detach(p, clip, sound, track)?,
        Op::AttachAudio {
            picture,
            sound,
            link,
        } => attach(p, picture, sound, link)?,
        _ => unreachable!("only reorder, detach and attach are routed here"),
    };
    apply_all(p, &ops).map_err(|e| match e {
        OpError::Batch { cause, .. } => *cause,
        other => other,
    })
}

/// Where each clip that moves ends up: clip id -> (track index, old start, new start).
type Plan = BTreeMap<ClipId, (usize, Time, Time)>;

fn reorder(p: &Project, ids: &[ClipId], n: i64, links: bool) -> Result<Vec<Op>, OpError> {
    if ids.is_empty() || n == 0 {
        return Err(OpError::OutOfRange);
    }
    let k = usize::try_from(n.unsigned_abs()).map_err(|_| OpError::OutOfRange)?;
    let right = n > 0;
    // Every clip in one sequence, grouped by track (ordered by track index, so the plan is deterministic).
    let mut seq = None;
    let mut by_track: BTreeMap<usize, Vec<ClipId>> = BTreeMap::new();
    for &id in ids {
        let loc = find_clip(p, id).ok_or(OpError::UnknownClip(id))?;
        if *seq.get_or_insert(loc.seq) != loc.seq {
            return Err(OpError::NotAdjacent);
        }
        let v = by_track.entry(loc.track).or_default();
        if !v.contains(&id) {
            v.push(id);
        }
    }
    let tracks = &p.sequences[seq.unwrap_or(0)].tracks;
    if links {
        // A listed clip linked to a listed clip on the lead track (the first clip's) is carried by that link, not hopped over its own
        // neighbours: a dragged picture's sound goes where the picture goes, whatever lies on the sound's track.
        let lead = find_clip(p, ids[0]).map_or(0, |l| l.track);
        let led: Vec<LinkId> = by_track
            .get(&lead)
            .into_iter()
            .flatten()
            .filter_map(|&id| find_clip(p, id).and_then(|l| tracks[l.track].clips[l.clip].link))
            .collect();
        for (_, v) in by_track.iter_mut().filter(|(&ti, _)| ti != lead) {
            v.retain(|&id| {
                find_clip(p, id)
                    .and_then(|l| tracks[l.track].clips[l.clip].link)
                    .is_none_or(|l| !led.contains(&l))
            });
        }
        by_track.retain(|_, v| !v.is_empty());
    }
    let mut plan: Plan = BTreeMap::new();
    // Selected clips first, then the jumped ones: the order links are passed on in.
    let mut jumped_all: Vec<ClipId> = Vec::new();
    for (&ti, sel) in &by_track {
        let clips = &tracks[ti].clips; // sorted by start
        let is_sel = |c: &Clip| sel.contains(&c.id);
        let first = clips.iter().position(is_sel).unwrap_or(0);
        let last = clips.iter().rposition(is_sel).unwrap_or(0);
        if clips[first..=last].iter().any(|c| !is_sel(c)) {
            return Err(OpError::NotAdjacent);
        }
        let (lo, hi) = (clips[first].start, end(&clips[last])?);
        let jumped: Vec<&Clip> = if right {
            clips[last + 1..].iter().take(k).collect()
        } else {
            clips[..first].iter().rev().take(k).collect() // nearest first
        };
        if jumped.len() < k {
            return Err(OpError::OutOfRange);
        }
        let mut shift = Time::ZERO;
        for j in &jumped {
            shift = add(shift, j.duration)?;
        }
        for c in &clips[first..=last] {
            let to = if right {
                add(c.start, shift)?
            } else {
                sub(c.start, shift)?
            };
            plan.insert(c.id, (ti, c.start, to));
        }
        // The jumped clips settle in their order, packed on the side the selection left.
        let mut to = if right { lo } else { sub(hi, shift)? };
        let settle: Vec<&Clip> = if right {
            jumped
        } else {
            jumped.into_iter().rev().collect()
        };
        for j in settle {
            plan.insert(j.id, (ti, j.start, to));
            jumped_all.push(j.id);
            to = add(to, j.duration)?;
        }
    }
    if links {
        let order: Vec<ClipId> = by_track
            .values()
            .flatten()
            .copied()
            .chain(jumped_all)
            .collect();
        for id in order {
            let (_, from, to) = plan[&id];
            let Some(link) = find_clip(p, id).and_then(|l| tracks[l.track].clips[l.clip].link)
            else {
                continue;
            };
            let delta = sub(to, from)?;
            for (ti, t) in tracks.iter().enumerate().filter(|(_, t)| !t.locked) {
                for c in t.clips.iter().filter(|c| c.link == Some(link)) {
                    if let std::collections::btree_map::Entry::Vacant(v) = plan.entry(c.id) {
                        v.insert((ti, c.start, add(c.start, delta)?));
                    }
                }
            }
        }
    }
    plan.retain(|_, (_, from, to)| from != to);
    // Park every moving clip past everything (old and new places), then put each in its new place: no step lands on a clip that
    // has not moved yet, and the last steps are refused only when the result itself overlaps.
    let mut park = Time::ZERO;
    for t in tracks {
        for c in &t.clips {
            park = park.max(end(c)?);
        }
    }
    for (&id, &(ti, _, to)) in &plan {
        let d = tracks[ti]
            .clips
            .iter()
            .find(|c| c.id == id)
            .map_or(Time::ZERO, |c| c.duration);
        park = park.max(add(to, d)?);
    }
    let mut room: BTreeMap<usize, Time> = BTreeMap::new();
    let mut away = Vec::new();
    let mut back = Vec::new();
    for (&id, &(ti, _, to)) in &plan {
        let track = tracks[ti].id;
        let c = tracks[ti]
            .clips
            .iter()
            .find(|c| c.id == id)
            .ok_or(OpError::UnknownClip(id))?;
        let at = room.entry(ti).or_insert(park);
        away.push(Op::Move {
            clip: id,
            track,
            start: *at,
        });
        *at = add(*at, c.duration)?;
        back.push(Op::Move {
            clip: id,
            track,
            start: to,
        });
    }
    away.extend(back);
    Ok(away)
}

fn end(c: &Clip) -> Result<Time, OpError> {
    c.end().ok_or(OpError::OutOfRange)
}

fn kind_of(p: &Project, id: ClipId) -> Result<(TrackKind, Clip), OpError> {
    let loc = find_clip(p, id).ok_or(OpError::UnknownClip(id))?;
    let t = &p.sequences[loc.seq].tracks[loc.track];
    Ok((t.kind, t.clips[loc.clip].clone()))
}

fn detach(
    p: &Project,
    clip: ClipId,
    sound: Option<ClipId>,
    track: Option<TrackId>,
) -> Result<Vec<Op>, OpError> {
    let loc = find_clip(p, clip).ok_or(OpError::UnknownClip(clip))?;
    let (kind, pic) = kind_of(p, clip)?;
    if kind != TrackKind::Video {
        return Err(OpError::NoSound);
    }
    let sounds: Vec<ClipId> = match pic.link {
        Some(link) => p.sequences[loc.seq]
            .tracks
            .iter()
            .filter(|t| t.kind == TrackKind::Audio)
            .flat_map(|t| t.clips.iter())
            .filter(|c| c.link == Some(link))
            .map(|c| c.id)
            .collect(),
        None => Vec::new(),
    };
    if !sounds.is_empty() {
        return Ok(std::iter::once(clip)
            .chain(sounds)
            .map(|clip| Op::SetLink { clip, link: None })
            .collect());
    }
    let (Some(id), Some(track)) = (sound, track) else {
        return Err(OpError::NoSound);
    };
    let mut c = pic;
    c.id = id;
    c.link = None;
    c.transform = Default::default();
    c.audio = Default::default();
    // The picture itself may be linked to other pictures; that group stays as it is.
    Ok(vec![Op::InsertClip { track, clip: c }])
}

fn attach(p: &Project, picture: ClipId, sound: ClipId, link: LinkId) -> Result<Vec<Op>, OpError> {
    let (pk, pic) = kind_of(p, picture)?;
    let (sk, snd) = kind_of(p, sound)?;
    if pk != TrackKind::Video || sk != TrackKind::Audio {
        return Err(OpError::KindMismatch);
    }
    let lined_up = pic.media == snd.media
        && pic.speed == snd.speed
        && scaled(sub(snd.start, pic.start)?, pic.speed).ok()
            == Some(sub(snd.source_in, pic.source_in)?);
    if !lined_up {
        return Err(OpError::NotInSync);
    }
    Ok(vec![
        Op::SetLink {
            clip: picture,
            link: Some(link),
        },
        Op::SetLink {
            clip: sound,
            link: Some(link),
        },
    ])
}
