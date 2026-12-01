//! Proxy jobs (ADR 0016, `docs/features/proxies.md`): which media get a lighter editing copy, its shape, and the resumable build job.
//!
//! Pure logic, no I/O: the host (the preview Worker on the web, the native shell on desktop) decodes, encodes and stores the segments, and asks
//! this module what to build next. A proxy is a run of independent segments of `seg_frames` source frames each (about 4 s); proxy frame `i` is
//! source frame `i` (same index, so the source timeline and its pts table stay authoritative). A segment counts as finished only when its file is
//! complete **and** listed in the manifest; anything else found on start is dropped and rebuilt, so an interrupted build loses at most one segment.
//!
//! JSON in and out (`plan_json`, `resume_json`, `step_json`) so the web and the desktop shell call the very same code.

use serde::{Deserialize, Serialize};

/// Bump when the shape or the file layout changes: old proxies are then ignored (and age out of the cache).
pub const PROXY_VERSION: u32 = 1;
/// Seconds of media per segment (independent file; a seek opens one).
pub const SEGMENT_SECONDS: f64 = 4.0;
/// Closed GOP length of the proxy, frames (no B-frames).
pub const PROXY_GOP: u32 = 30;
/// Short edge of the proxy on capable devices; `LOW_SHORT_EDGE` on the low tier or with <= 4 GB of memory.
pub const SHORT_EDGE: u32 = 720;
pub const LOW_SHORT_EDGE: u32 = 540;
/// Auto policy: a source whose long edge is above this gets a proxy (4K and up).
pub const AUTO_LONG_EDGE: u32 = 1920;
/// Auto policy: a source whose estimated (or measured) seek p95 is above this gets a proxy, ms (the scrub budget, docs/PERFORMANCE.md).
pub const SEEK_BUDGET_MS: f64 = 120.0;
/// Bitrate caps, bits per second (ADR 0016): 3.5 Mbps at 720p, 2 Mbps at 540p, at most 10% of a source under 35 Mbps, never below the floor.
pub const CAP_720: u32 = 3_500_000;
pub const CAP_540: u32 = 2_000_000;
pub const MIN_BITRATE: u32 = 300_000;
/// Storage cap for all proxies on a device (least recently used first), shared with the kept-copies budget (ADR 0021).
pub const CAP_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ProxyMode {
    /// The policy decides (default).
    #[default]
    Auto,
    /// The user asked for a lighter copy ("Make a lighter copy for editing").
    On,
    /// The user turned it off for this item.
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    Low,
    Mid,
    #[default]
    High,
}

/// What the host knows about a media item when it asks for a plan.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyInput {
    /// Coded picture size of the source (rotation stays metadata, never baked in).
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    /// Video frames in the source.
    pub frames: u32,
    /// Source video bitrate, bits per second; 0 = unknown.
    #[serde(default)]
    pub bitrate: u32,
    /// The strip policy's estimated seek p95 (ms), or a measured one; `None` = unknown.
    #[serde(default)]
    pub seek_p95_ms: Option<f64>,
    #[serde(default)]
    pub tier: Tier,
    /// Device memory in GB (`navigator.deviceMemory`); `None` = unknown (counts as plenty).
    #[serde(default)]
    pub memory_gb: Option<f64>,
    #[serde(default)]
    pub mode: ProxyMode,
    /// The media's content fingerprint (`b3-64k:<size>:<hash>`, else its locator): the cache key, so another project reuses the same proxy.
    pub fingerprint: String,
}

/// The proxy's shape: H.264, no B-frames, closed GOP, constant frame rate, segments of `seg_frames`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyShape {
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub gop: u32,
    pub seg_frames: u32,
    pub segments: u32,
    pub frames: u32,
    pub bitrate: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyPlan {
    pub build: bool,
    /// `off`, `none` (no video), `forced` (the user asked), `resolution`, `decode-cost`, `fast-enough`.
    pub reason: String,
    pub shape: ProxyShape,
    /// Storage key prefix: `proxy/<fingerprint>/v<version>-<short edge>p-g<gop>-avc`; segments are `<key>/<n>`, the manifest `<key>/m`.
    pub key: String,
}

fn even(v: f64) -> u32 {
    ((v / 2.0).round() as u32 * 2).max(2)
}

/// The proxy's shape for a source: short edge 720 (540 on a low tier / <= 4 GB), never upscaled, bitrate capped per ADR 0016.
pub fn shape_for(i: &ProxyInput) -> ProxyShape {
    let low = i.tier == Tier::Low || i.memory_gb.is_some_and(|m| m <= 4.0);
    let target = if low { LOW_SHORT_EDGE } else { SHORT_EDGE };
    let short = i.width.min(i.height).max(1);
    let k = (target as f64 / short as f64).min(1.0);
    let (width, height) = (even(i.width as f64 * k), even(i.height as f64 * k));
    let (fps_num, fps_den) = if i.fps_num == 0 || i.fps_den == 0 {
        (30, 1)
    } else {
        (i.fps_num, i.fps_den)
    };
    let fps = fps_num as f64 / fps_den as f64;
    let seg_frames = ((SEGMENT_SECONDS * fps).round() as u32).max(1);
    let cap = if width.min(height) <= LOW_SHORT_EDGE {
        CAP_540
    } else {
        CAP_720
    };
    let bitrate = if i.bitrate > 0 && i.bitrate < 35_000_000 {
        cap.min(i.bitrate / 10)
    } else {
        cap
    }
    .max(MIN_BITRATE);
    ProxyShape {
        width,
        height,
        fps_num,
        fps_den,
        gop: PROXY_GOP,
        seg_frames,
        segments: i.frames.div_ceil(seg_frames),
        frames: i.frames,
        bitrate,
    }
}

/// The policy (ADR 0016 point 6) plus the per-item switch: Off never, On always, Auto for long edge > 1920 or a seek p95 over the budget.
pub fn plan(i: &ProxyInput) -> ProxyPlan {
    let shape = shape_for(i);
    let key = format!(
        "proxy/{}/v{}-{}p-g{}-avc",
        i.fingerprint,
        PROXY_VERSION,
        shape.width.min(shape.height),
        shape.gop
    );
    let (build, reason) = if i.frames == 0 || i.width == 0 || i.height == 0 {
        (false, "none")
    } else {
        match i.mode {
            ProxyMode::Off => (false, "off"),
            ProxyMode::On => (true, "forced"),
            ProxyMode::Auto if i.width.max(i.height) > AUTO_LONG_EDGE => (true, "resolution"),
            ProxyMode::Auto if i.seek_p95_ms.is_some_and(|ms| ms > SEEK_BUDGET_MS) => {
                (true, "decode-cost")
            }
            ProxyMode::Auto => (false, "fast-enough"),
        }
    };
    ProxyPlan {
        build,
        reason: reason.into(),
        shape,
        key,
    }
}

/// Where a job stands. `Waiting` = paused because the user is playing or scrubbing (the build only takes what the foreground leaves).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum JobState {
    Idle,
    Queued,
    Building { segment: u32 },
    Waiting { segment: u32 },
    Ready,
    Failed { reason: String },
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum JobEvent {
    /// Put in the build queue (policy said yes, or the user asked).
    Queue,
    /// The host starts (or resumes) work on the next missing segment.
    Begin,
    /// The foreground is busy: hold.
    Yield,
    /// Segment `segment` is written and listed in the manifest.
    Done {
        segment: u32,
    },
    /// The cache evicted (or lost) segment `segment`: not finished any more.
    Evicted {
        segment: u32,
    },
    /// The host stopped mid-segment without an error (reload, Worker restart): the partial segment is lost, the rest stays.
    Interrupted,
    Cancel,
    Fail,
}

/// A proxy build: which segments are finished and what happens next. Serialised as the manifest (`done` is the list of finished segments).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyJob {
    pub v: u32,
    pub segments: u32,
    pub seg_frames: u32,
    pub frames: u32,
    pub done: Vec<u32>,
    pub state: JobState,
    /// The segment the playhead is in (set by the host): the build continues from there outward, so the part being edited is smooth first.
    /// Not part of the resume rule; old manifests without it read as `None` (front to back).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<u32>,
}

/// Starting a job from what storage holds: `files` are the segments whose files exist, `listed` the manifest's `done`; `drop` are files to delete.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resumed {
    pub job: ProxyJob,
    pub drop: Vec<u32>,
}

impl ProxyJob {
    pub fn new(shape: &ProxyShape) -> Self {
        Self {
            v: PROXY_VERSION,
            segments: shape.segments,
            seg_frames: shape.seg_frames,
            frames: shape.frames,
            done: vec![],
            state: JobState::Idle,
            focus: None,
        }
    }

    /// Resume rule (ADR 0016 point 5): finished = file present AND listed (and in range). A listed segment without its file is rebuilt; a file
    /// that is not listed (cut short, `.tmp`) is dropped. A manifest of another version or shape is ignored (fresh job, every file dropped).
    pub fn resume(shape: &ProxyShape, manifest: Option<&ProxyJob>, files: &[u32]) -> Resumed {
        let mut job = Self::new(shape);
        let compatible = manifest.is_some_and(|m| {
            m.v == PROXY_VERSION
                && m.segments == shape.segments
                && m.seg_frames == shape.seg_frames
                && m.frames == shape.frames
        });
        let listed: &[u32] = match manifest {
            Some(m) if compatible => &m.done,
            _ => &[],
        };
        let mut done: Vec<u32> = listed
            .iter()
            .copied()
            .filter(|s| *s < shape.segments && files.contains(s))
            .collect();
        done.sort_unstable();
        done.dedup();
        let mut drop: Vec<u32> = files
            .iter()
            .copied()
            .filter(|s| !done.contains(s))
            .collect();
        drop.sort_unstable();
        drop.dedup();
        job.done = done;
        if job.complete() {
            job.state = JobState::Ready;
        }
        Resumed { job, drop }
    }

    pub fn complete(&self) -> bool {
        self.done.len() as u32 >= self.segments
    }

    /// The next segment to build, or `None` when complete: the first missing one at or after `focus` (the playhead's segment), else the first
    /// missing one from the start (front to back when there is no focus).
    pub fn next_segment(&self) -> Option<u32> {
        let from = self.focus.unwrap_or(0).min(self.segments);
        (from..self.segments)
            .chain(0..from)
            .find(|s| !self.done.contains(s))
    }

    /// Source frames covered by finished segments.
    pub fn done_frames(&self) -> u64 {
        self.done
            .iter()
            .map(|s| (self.frames.saturating_sub(s * self.seg_frames)).min(self.seg_frames) as u64)
            .sum()
    }

    /// 0..=1 by frames.
    pub fn progress(&self) -> f64 {
        if self.frames == 0 {
            return if self.complete() { 1.0 } else { 0.0 };
        }
        (self.done_frames() as f64 / self.frames as f64).min(1.0)
    }

    /// True when source frame `index` lies in a finished segment (the preview can read it from the proxy).
    pub fn covers(&self, index: u32) -> bool {
        self.seg_frames > 0 && index < self.frames && self.done.contains(&(index / self.seg_frames))
    }

    /// Applies an event. Invalid transitions are errors and leave the job unchanged (the host has a bug, never a silent state change).
    pub fn step(&mut self, e: JobEvent) -> Result<(), String> {
        use JobState::*;
        let next = match (&self.state, e) {
            (_, JobEvent::Cancel) => Cancelled,
            (_, JobEvent::Fail) => Failed {
                reason: "build failed".into(),
            },
            (_, JobEvent::Evicted { segment }) => {
                self.done.retain(|s| *s != segment);
                match &self.state {
                    Ready => Idle,
                    s => s.clone(),
                }
            }
            (Ready, JobEvent::Queue) => Ready,
            (Idle | Cancelled | Failed { .. }, JobEvent::Queue) => Queued,
            (Queued | Building { .. } | Waiting { .. }, JobEvent::Queue) => self.state.clone(),
            (Queued | Waiting { .. } | Building { .. }, JobEvent::Begin) => {
                match self.next_segment() {
                    Some(segment) => Building { segment },
                    None => Ready,
                }
            }
            (Building { segment } | Waiting { segment }, JobEvent::Yield) => {
                Waiting { segment: *segment }
            }
            // A finished segment counts whichever segment the job is on now: the playhead may have moved while it was being encoded (the job
            // then went on to the playhead's segment, W3-1), or a second lane finished it. Only a segment in range is accepted.
            (Building { .. } | Waiting { .. }, JobEvent::Done { segment: d })
                if d < self.segments =>
            {
                if !self.done.contains(&d) {
                    self.done.push(d);
                    self.done.sort_unstable();
                }
                match (&self.state, self.next_segment()) {
                    (_, None) => Ready,
                    (Waiting { segment }, Some(_)) if !self.done.contains(segment) => {
                        Waiting { segment: *segment }
                    }
                    (Waiting { .. }, Some(segment)) => Waiting { segment },
                    (_, Some(segment)) => Building { segment },
                }
            }
            (Building { .. } | Waiting { .. } | Queued, JobEvent::Interrupted) => Idle,
            (s, e) => return Err(format!("proxy job: {e:?} is not valid while {s:?}")),
        };
        self.state = next;
        Ok(())
    }
}

// ---- JSON doors (wasm and the desktop shell call these) ----

pub fn plan_json(input: &str) -> Result<String, String> {
    let i: ProxyInput =
        serde_json::from_str(input).map_err(|e| format!("proxy plan input: {e}"))?;
    serde_json::to_string(&plan(&i)).map_err(|e| e.to_string())
}

/// `shape` = a plan's shape, `manifest` = the stored manifest (empty or unreadable = none), `files` = segment numbers whose files exist.
pub fn resume_json(shape: &str, manifest: &str, files: &[u32]) -> Result<String, String> {
    let shape: ProxyShape = serde_json::from_str(shape).map_err(|e| format!("proxy shape: {e}"))?;
    let m: Option<ProxyJob> = serde_json::from_str(manifest).ok();
    serde_json::to_string(&ProxyJob::resume(&shape, m.as_ref(), files)).map_err(|e| e.to_string())
}

pub fn step_json(job: &str, event: &str) -> Result<String, String> {
    let mut j: ProxyJob = serde_json::from_str(job).map_err(|e| format!("proxy job: {e}"))?;
    let e: JobEvent = serde_json::from_str(event).map_err(|e| format!("proxy event: {e}"))?;
    j.step(e)?;
    serde_json::to_string(&j).map_err(|e| e.to_string())
}

/// Downscales RGBA (`sw` x `sh`) to `dw` x `dh` by area averaging (box filter): the desktop shell's proxy path, where frames arrive as RGBA.
pub fn scale_rgba(src: &[u8], sw: u32, sh: u32, dw: u32, dh: u32) -> Result<Vec<u8>, String> {
    let (sw, sh, dw, dh) = (sw as usize, sh as usize, dw as usize, dh as usize);
    if src.len() != sw * sh * 4 || dw == 0 || dh == 0 || sw == 0 || sh == 0 {
        return Err("scale_rgba: size mismatch".into());
    }
    let mut out = vec![0u8; dw * dh * 4];
    for y in 0..dh {
        let (y0, y1) = (
            y * sh / dh,
            ((y + 1) * sh).div_ceil(dh).min(sh).max(y * sh / dh + 1),
        );
        for x in 0..dw {
            let (x0, x1) = (
                x * sw / dw,
                ((x + 1) * sw).div_ceil(dw).min(sw).max(x * sw / dw + 1),
            );
            let mut acc = [0u32; 4];
            for sy in y0..y1 {
                let row = &src[(sy * sw + x0) * 4..(sy * sw + x1) * 4];
                for px in row.chunks_exact(4) {
                    for c in 0..4 {
                        acc[c] += px[c] as u32;
                    }
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            let o = (y * dw + x) * 4;
            for c in 0..4 {
                out[o + c] = ((acc[c] + n / 2) / n) as u8;
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(w: u32, h: u32, frames: u32) -> ProxyInput {
        ProxyInput {
            width: w,
            height: h,
            fps_num: 30,
            fps_den: 1,
            frames,
            bitrate: 0,
            seek_p95_ms: None,
            tier: Tier::High,
            memory_gb: None,
            mode: ProxyMode::Auto,
            fingerprint: "b3-64k:10:abc".into(),
        }
    }

    #[test]
    fn policy_auto_builds_4k_and_slow_seeks_only() {
        let p = plan(&input(3840, 2160, 300));
        assert!(p.build);
        assert_eq!(p.reason, "resolution");
        let hd = plan(&input(1920, 1080, 300));
        assert!(!hd.build);
        assert_eq!(hd.reason, "fast-enough");
        let slow = plan(&ProxyInput {
            seek_p95_ms: Some(202.0),
            ..input(1920, 1080, 300)
        });
        assert!(slow.build);
        assert_eq!(slow.reason, "decode-cost");
        // Portrait 4K is still 4K.
        assert!(plan(&input(2160, 3840, 300)).build);
    }

    #[test]
    fn user_switch_wins_over_policy() {
        assert!(
            !plan(&ProxyInput {
                mode: ProxyMode::Off,
                ..input(3840, 2160, 300)
            })
            .build
        );
        let on = plan(&ProxyInput {
            mode: ProxyMode::On,
            ..input(1280, 720, 300)
        });
        assert!(on.build);
        assert_eq!(on.reason, "forced");
        assert!(
            !plan(&ProxyInput {
                mode: ProxyMode::On,
                ..input(0, 0, 0)
            })
            .build
        );
    }

    #[test]
    fn shape_follows_adr_0016() {
        let s = shape_for(&input(3840, 2160, 300));
        assert_eq!(
            (
                s.width,
                s.height,
                s.gop,
                s.seg_frames,
                s.segments,
                s.bitrate
            ),
            (1280, 720, 30, 120, 3, CAP_720)
        );
        let low = shape_for(&ProxyInput {
            tier: Tier::Low,
            ..input(3840, 2160, 300)
        });
        assert_eq!((low.width, low.height, low.bitrate), (960, 540, CAP_540));
        let small_mem = shape_for(&ProxyInput {
            memory_gb: Some(4.0),
            ..input(2160, 3840, 300)
        });
        assert_eq!((small_mem.width, small_mem.height), (540, 960));
        // Never upscaled; 10% of a source under 35 Mbps; floor.
        let up = shape_for(&ProxyInput {
            bitrate: 8_000_000,
            ..input(640, 360, 10)
        });
        assert_eq!((up.width, up.height, up.bitrate), (640, 360, 800_000));
        assert_eq!(
            shape_for(&ProxyInput {
                bitrate: 1_000_000,
                ..input(3840, 2160, 10)
            })
            .bitrate,
            MIN_BITRATE
        );
        // 29.97: round(4 x fps) frames per segment.
        let ntsc = shape_for(&ProxyInput {
            fps_num: 30000,
            fps_den: 1001,
            ..input(3840, 2160, 1000)
        });
        assert_eq!((ntsc.seg_frames, ntsc.segments), (120, 9));
    }

    #[test]
    fn key_is_content_and_shape() {
        let p = plan(&input(3840, 2160, 300));
        assert_eq!(p.key, "proxy/b3-64k:10:abc/v1-720p-g30-avc");
    }

    fn shape() -> ProxyShape {
        shape_for(&input(3840, 2160, 300)) // 3 segments of 120 frames, the last 60
    }

    #[test]
    fn job_runs_front_to_back_and_reports_progress() {
        let mut j = ProxyJob::new(&shape());
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Begin).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 0 });
        j.step(JobEvent::Done { segment: 0 }).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 1 });
        assert!((j.progress() - 0.4).abs() < 1e-9);
        assert!(j.covers(119) && !j.covers(120));
        j.step(JobEvent::Yield).unwrap();
        assert_eq!(j.state, JobState::Waiting { segment: 1 });
        // A segment whose encode finished just as the user started playing is recorded while waiting (W3-1); the job stays paused.
        j.step(JobEvent::Done { segment: 1 }).unwrap();
        assert_eq!(j.state, JobState::Waiting { segment: 2 });
        j.step(JobEvent::Begin).unwrap();
        j.step(JobEvent::Done { segment: 2 }).unwrap();
        assert_eq!(j.state, JobState::Ready);
        assert!((j.progress() - 1.0).abs() < 1e-9);
    }

    #[test]
    fn wrong_segment_is_rejected_and_state_kept() {
        let mut j = ProxyJob::new(&shape());
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Begin).unwrap();
        let before = j.clone();
        assert!(j.step(JobEvent::Done { segment: 3 }).is_err()); // out of range (3 segments)
        assert_eq!(j, before);
        assert!(
            ProxyJob::new(&shape()).step(JobEvent::Begin).is_err(),
            "idle must be queued first"
        );
    }

    #[test]
    fn resume_after_interrupt_keeps_finished_segments_and_drops_the_partial_one() {
        let s = shape();
        let mut j = ProxyJob::new(&s);
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Begin).unwrap();
        j.step(JobEvent::Done { segment: 0 }).unwrap();
        // Reload while segment 1 was being written: its file exists but is not listed.
        j.step(JobEvent::Interrupted).unwrap();
        assert_eq!(j.state, JobState::Idle);
        let manifest = j.clone();
        let r = ProxyJob::resume(&s, Some(&manifest), &[0, 1]);
        assert_eq!(r.job.done, vec![0]);
        assert_eq!(r.drop, vec![1]);
        assert_eq!(r.job.next_segment(), Some(1));
        let mut k = r.job;
        k.step(JobEvent::Queue).unwrap();
        k.step(JobEvent::Begin).unwrap();
        assert_eq!(
            k.state,
            JobState::Building { segment: 1 },
            "resumes at the first missing segment"
        );
        k.step(JobEvent::Done { segment: 1 }).unwrap();
        k.step(JobEvent::Done { segment: 2 }).unwrap();
        assert_eq!(k.state, JobState::Ready);
    }

    #[test]
    fn resume_rebuilds_listed_segments_whose_file_is_gone_and_ignores_other_shapes() {
        let s = shape();
        let m = ProxyJob {
            done: vec![0, 1, 2],
            state: JobState::Ready,
            ..ProxyJob::new(&s)
        };
        let r = ProxyJob::resume(&s, Some(&m), &[0, 2]);
        assert_eq!(r.job.done, vec![0, 2]);
        assert_eq!(r.job.state, JobState::Idle);
        assert_eq!(r.job.next_segment(), Some(1));
        let full = ProxyJob::resume(&s, Some(&m), &[0, 1, 2]);
        assert_eq!(full.job.state, JobState::Ready);
        let other = ProxyJob {
            seg_frames: 60,
            ..m.clone()
        };
        let r = ProxyJob::resume(&s, Some(&other), &[0, 1]);
        assert!(r.job.done.is_empty());
        assert_eq!(r.drop, vec![0, 1]);
        let old = ProxyJob { v: 0, ..m };
        assert!(ProxyJob::resume(&s, Some(&old), &[0]).job.done.is_empty());
    }

    #[test]
    fn eviction_and_cancel() {
        let s = shape();
        let mut j = ProxyJob::resume(
            &s,
            Some(&ProxyJob {
                done: vec![0, 1, 2],
                ..ProxyJob::new(&s)
            }),
            &[0, 1, 2],
        )
        .job;
        assert_eq!(j.state, JobState::Ready);
        j.step(JobEvent::Evicted { segment: 1 }).unwrap();
        assert_eq!(
            (j.state.clone(), j.next_segment()),
            (JobState::Idle, Some(1))
        );
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Cancel).unwrap();
        assert_eq!(j.state, JobState::Cancelled);
        j.step(JobEvent::Queue).unwrap();
        assert_eq!(
            j.state,
            JobState::Queued,
            "a cancelled job can be queued again"
        );
        assert_eq!(j.done, vec![0, 2], "cancel keeps finished segments");
    }

    #[test]
    fn focus_builds_from_the_playhead_outward_then_wraps() {
        let mut j = ProxyJob::new(&shape_for(&input(3840, 2160, 720))); // 6 segments of 120 frames
        j.focus = Some(3);
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Begin).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 3 });
        j.step(JobEvent::Done { segment: 3 }).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 4 });
        j.step(JobEvent::Done { segment: 4 }).unwrap();
        j.step(JobEvent::Done { segment: 5 }).unwrap();
        // past the end: back to the start
        assert_eq!(j.state, JobState::Building { segment: 0 });
        // the playhead moved back: the next segment follows it
        j.focus = Some(1);
        j.step(JobEvent::Done { segment: 0 }).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 1 });
        j.step(JobEvent::Done { segment: 1 }).unwrap();
        j.step(JobEvent::Done { segment: 2 }).unwrap();
        assert_eq!(j.state, JobState::Ready);
        // a focus past the end is clamped; an old manifest without `focus` reads as front to back
        let mut k = ProxyJob::new(&shape());
        k.focus = Some(99);
        assert_eq!(k.next_segment(), Some(0));
        let old: ProxyJob = serde_json::from_str(r#"{"v":1,"segments":3,"segFrames":120,"frames":300,"done":[0],"state":{"kind":"idle"}}"#).unwrap();
        assert_eq!((old.focus, old.next_segment()), (None, Some(1)));
    }

    #[test]
    fn a_segment_finished_after_the_playhead_moved_is_recorded_w3_1() {
        // W3-1 root cause: segment 0 was being encoded, the user played into segment 2, the build resumed there (Building{2}), then segment 0's
        // file was finished. That `done{0}` used to be rejected, the build was marked failed and segment 0's file was left unlisted (the stub).
        let mut j = ProxyJob::new(&shape());
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Begin).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 0 });
        j.step(JobEvent::Yield).unwrap();
        j.focus = Some(2);
        j.step(JobEvent::Begin).unwrap();
        assert_eq!(j.state, JobState::Building { segment: 2 });
        j.step(JobEvent::Done { segment: 0 }).unwrap();
        assert_eq!(j.done, vec![0]);
        assert_eq!(j.state, JobState::Building { segment: 2 });
        // Finished while paused: stays paused, on a segment still missing.
        j.step(JobEvent::Yield).unwrap();
        j.step(JobEvent::Done { segment: 2 }).unwrap();
        assert_eq!(j.state, JobState::Waiting { segment: 1 });
        j.step(JobEvent::Begin).unwrap();
        j.step(JobEvent::Done { segment: 1 }).unwrap();
        assert_eq!(j.state, JobState::Ready);
        assert!(j.complete());
        // Out of range is still a host bug.
        let mut k = ProxyJob::new(&shape());
        k.step(JobEvent::Queue).unwrap();
        k.step(JobEvent::Begin).unwrap();
        assert!(k.step(JobEvent::Done { segment: 9 }).is_err());
        assert_eq!(k.state, JobState::Building { segment: 0 });
    }

    #[test]
    fn starved_or_cancelled_is_not_done() {
        // A build that waited the whole time (the user kept playing), was interrupted, cancelled or failed has finished nothing: never ready,
        // nothing listed, and queueing it again continues where it stopped.
        let mut j = ProxyJob::new(&shape());
        j.step(JobEvent::Queue).unwrap();
        j.step(JobEvent::Begin).unwrap();
        for _ in 0..50 {
            j.step(JobEvent::Yield).unwrap();
        }
        assert_eq!(j.state, JobState::Waiting { segment: 0 });
        assert!(j.done.is_empty() && !j.complete() && j.progress() == 0.0);
        j.step(JobEvent::Begin).unwrap();
        j.step(JobEvent::Done { segment: 0 }).unwrap();
        for e in [JobEvent::Interrupted, JobEvent::Cancel, JobEvent::Fail] {
            let mut x = j.clone();
            x.step(e).unwrap();
            assert_eq!(x.done, vec![0], "{e:?}");
            assert!(!x.complete() && x.state != JobState::Ready, "{e:?}");
            assert!(
                x.step(JobEvent::Done { segment: 1 }).is_err(),
                "{e:?}: nothing is recorded once stopped"
            );
            x.step(JobEvent::Queue).unwrap();
            x.step(JobEvent::Begin).unwrap();
            assert_eq!(
                x.state,
                JobState::Building { segment: 1 },
                "{e:?}: resumes at the first missing segment"
            );
        }
        // A cancelled manifest read back after a reload is resumed, not taken as finished.
        let mut c = j.clone();
        c.step(JobEvent::Cancel).unwrap();
        let r = ProxyJob::resume(&shape(), Some(&c), &[0]);
        assert_eq!(r.job.done, vec![0]);
        assert_eq!(r.job.state, JobState::Idle);
    }

    #[test]
    fn json_doors_round_trip() {
        let p: ProxyPlan = serde_json::from_str(&plan_json(r#"{"width":3840,"height":2160,"fpsNum":30,"fpsDen":1,"frames":300,"fingerprint":"x"}"#).unwrap()).unwrap();
        assert!(p.build);
        let shape = serde_json::to_string(&p.shape).unwrap();
        let r: Resumed = serde_json::from_str(&resume_json(&shape, "", &[2]).unwrap()).unwrap();
        assert_eq!(r.drop, vec![2]);
        let job = serde_json::to_string(&r.job).unwrap();
        let q = step_json(&job, r#"{"kind":"queue"}"#).unwrap();
        let b: ProxyJob =
            serde_json::from_str(&step_json(&q, r#"{"kind":"begin"}"#).unwrap()).unwrap();
        assert_eq!(b.state, JobState::Building { segment: 0 });
        assert!(step_json(&job, r#"{"kind":"done","segment":0}"#).is_err());
        assert!(plan_json("{").is_err());
    }

    #[test]
    fn scale_rgba_averages() {
        let src: Vec<u8> = [
            [0u8, 0, 0, 255],
            [255, 255, 255, 255],
            [0, 0, 0, 255],
            [255, 255, 255, 255],
        ]
        .concat();
        let out = scale_rgba(&src, 2, 2, 1, 1).unwrap();
        assert_eq!(out, vec![128, 128, 128, 255]);
        assert_eq!(scale_rgba(&src, 2, 2, 2, 2).unwrap(), src);
        assert!(scale_rgba(&src, 3, 2, 1, 1).is_err());
    }
}
