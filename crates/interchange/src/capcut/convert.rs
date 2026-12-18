//! A CapCut timeline document to an OverCut project (`docs/features/capcut-import.md` has the field-by-field table).
//!
//! CapCut times are microseconds; clip edges on the timeline are snapped to the project's frames (CapCut itself snaps them when it opens a
//! draft), source positions are kept to the tick. Positions are in half canvas widths / heights with y up; OverCut's are in canvas widths /
//! heights with y down.

use super::names;
use super::source::Draft;
use super::{ImportError, Imported, Report, ReportMedia};
use app_model::{
    Animated, Background, BackgroundMode, BlendMode, Clip, ClipAudio, ClipId, ClipTransform,
    ClipTransition, Easing, EffectId, EffectInstance, Fit, IdSource, Keyframe, LinkId, MediaId,
    MediaKind, MediaRef, Motion, MotionUnit, Project, ProjectId, Rational, Resolution, Sequence,
    SequenceId, TextAlign, TextBox, TextContent, TextFont, TextMotion, TextShadow, TextStroke,
    Time, Track, TrackId, TrackKind, MAX_MOTION_TICKS, MAX_TEXT_CHARS, MAX_TEXT_SIZE,
    MAX_TRACK_NAME, MAX_VOLUME, MIN_TEXT_SIZE, SCHEMA_VERSION,
};
use serde_json::Value;
use std::collections::HashMap;

/// Text size: CapCut's size 15 (its default) is about 7% of the canvas's shorter side. A calibration from CapCut's look, not a documented unit.
const EM_PER_CAPCUT_SIZE: f64 = 0.07 / 15.0;

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64).filter(|x| x.is_finite())
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn flag(v: &Value, k: &str) -> Option<bool> {
    v.get(k).and_then(Value::as_bool)
}
fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// `#rrggbb` or `#rrggbbaa` to sRGB.
fn hex(s: &str) -> Option<[u8; 3]> {
    let h = s.trim().trim_start_matches('#');
    if h.len() < 6 || !h.is_char_boundary(6) {
        return None;
    }
    let b = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([b(0)?, b(2)?, b(4)?])
}

/// `[r, g, b]` in 0..1 to sRGB.
fn rgb(v: &Value) -> Option<[u8; 3]> {
    let a = v.as_array()?;
    let c = |i: usize| {
        a.get(i)
            .and_then(Value::as_f64)
            .map(|x| (x.clamp(0.0, 1.0) * 255.0).round() as u8)
    };
    Some([c(0)?, c(1)?, c(2)?])
}

/// The draft's frame rate as OverCut stores it (NTSC rates exactly).
fn frame_rate(fps: f64) -> Rational {
    let fps = if fps.is_finite() && fps > 0.0 && fps <= 240.0 {
        fps
    } else {
        30.0
    };
    for n in [24, 30, 60, 120] {
        let ntsc = f64::from(n) * 1000.0 / 1001.0;
        if (fps - ntsc).abs() < 0.005 {
            return Rational {
                num: i64::from(n) * 1000,
                den: 1001,
            };
        }
    }
    Rational {
        num: fps.round().max(1.0) as i64,
        den: 1,
    }
}

/// Basename of a path written on either system.
fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// True for a file in CapCut's own folders (library sounds, recordings, caches): it exists only where CapCut ran.
fn in_capcut_folders(path: &str) -> bool {
    let p = path.replace('\\', "/").to_lowercase();
    p.contains("/capcut/")
        || p.contains("/jianyingpro")
        || p.contains("com.lveditor.draft")
        || p.contains("/user data/")
}

fn gcd(a: i64, b: i64) -> i64 {
    if b == 0 {
        a.abs()
    } else {
        gcd(b, a % b)
    }
}

struct Ctx<'a, I: IdSource> {
    ids: &'a mut I,
    fps: Rational,
    width: f64,
    height: f64,
    /// Every material by id.
    materials: HashMap<&'a str, (&'a str, &'a Value)>,
    /// One media item per source file (by path, else by material id).
    media: Vec<MediaRef>,
    media_by_key: HashMap<String, MediaId>,
    report: Report,
}

/// A CapCut segment's place on the timeline, snapped to frames: `(start, duration)`, or `None` for a segment of no length.
fn place(seg: &Value, fps: Rational) -> Option<(Time, Time)> {
    let r = seg.get("target_timerange")?;
    let start = num(r, "start").unwrap_or(0.0).max(0.0);
    let dur = num(r, "duration")?;
    if dur <= 0.0 {
        return None;
    }
    let rate = fps.num as f64 / fps.den as f64;
    let f0 = (start * rate / 1e6).round() as i64;
    let f1 = (((start + dur) * rate / 1e6).round() as i64).max(f0 + 1);
    let a = Time::from_frame_index(f0, fps)?;
    let b = Time::from_frame_index(f1, fps)?;
    Some((a, Time::from_ticks(b.ticks() - a.ticks())))
}

fn base_clip(ids: &mut impl IdSource, media: MediaId, start: Time, duration: Time) -> Clip {
    Clip {
        id: ClipId::new(ids),
        media,
        start,
        source_in: Time::ZERO,
        duration,
        speed: Rational { num: 1, den: 1 },
        reverse: false,
        link: None,
        group: None,
        transform: Box::default(),
        audio: ClipAudio::default(),
        text: None,
        effects: Vec::new(),
        transition: None,
        blend: BlendMode::default(),
        masks: Vec::new(),
        adjustment: false,
        nested: None,
        ramp: None,
    }
}

fn new_track(ids: &mut impl IdSource, kind: TrackKind, name: &str) -> Track {
    Track {
        id: TrackId::new(ids),
        kind,
        name: name
            .chars()
            .take(MAX_TRACK_NAME)
            .collect::<String>()
            .trim()
            .to_string(),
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
    }
}

impl<'a, I: IdSource> Ctx<'a, I> {
    fn material(&self, id: &str) -> Option<(&'a str, &'a Value)> {
        self.materials.get(id).copied()
    }

    /// The segment's companion materials of one kind (`audio_fades`, `transitions`, `material_animations`, `canvases`, ...).
    fn companion(&self, seg: &Value, kind: &str) -> Option<&'a Value> {
        arr(seg, "extra_material_refs")
            .iter()
            .filter_map(Value::as_str)
            .filter_map(|r| self.material(r))
            .find(|(k, _)| *k == kind)
            .map(|(_, m)| m)
    }

    /// The media item for a video / photo / audio material, made on first use.
    fn media_for(&mut self, mat: &Value, kind: MediaKind) -> MediaId {
        let path = text(mat, "path").to_string();
        let key = if path.is_empty() {
            format!("id:{}", text(mat, "id"))
        } else {
            format!("path:{path}")
        };
        if let Some(id) = self.media_by_key.get(&key) {
            return *id;
        }
        let shown = [text(mat, "material_name"), text(mat, "name")]
            .into_iter()
            .find(|s| !s.is_empty())
            .unwrap_or("");
        let name = if path.is_empty() {
            shown
        } else {
            file_name(&path)
        };
        let name = if name.is_empty() {
            "CapCut media"
        } else {
            name
        };
        let id = MediaId::new(self.ids);
        let duration = match kind {
            MediaKind::Image => None,
            _ => num(mat, "duration")
                .filter(|d| *d > 0.0)
                .and_then(|d| Time::from_micros(d as i64)),
        };
        self.media.push(MediaRef {
            id,
            kind,
            name: name.to_string(),
            // The desktop app reads `path:` uris where they lie: on the computer CapCut ran on the files come back by themselves. Elsewhere
            // the item shows as missing until the person picks the file (matched by name).
            uri: if path.is_empty() {
                format!("capcut:{}", text(mat, "id"))
            } else {
                format!("path:{path}")
            },
            hash: None,
            duration,
            tags: Vec::new(),
        });
        self.report.media.push(ReportMedia {
            media: id,
            name: name.to_string(),
            path: path.clone(),
            capcut_library: path.is_empty() || in_capcut_folders(&path),
        });
        self.media_by_key.insert(key, id);
        id
    }

    /// Position, scale, rotation, opacity, flip and their keyframes (the segment's `clip` and `common_keyframes`).
    fn transform(&mut self, seg: &Value, crop: Option<&Value>) -> ClipTransform {
        let mut t = ClipTransform::default();
        let c = seg.get("clip").filter(|c| c.is_object());
        if let Some(c) = c {
            let pair = |k: &str, a: &str| c.get(k).and_then(|o| num(o, a));
            let scale = |v: Option<f64>| {
                v.filter(|s| *s > 0.0)
                    .map(|s| s.clamp(0.01, 100.0))
                    .unwrap_or(1.0)
            };
            t.scale_x = Animated::constant(scale(pair("scale", "x")));
            t.scale_y = Animated::constant(scale(pair("scale", "y")));
            t.position_x = Animated::constant(pair("transform", "x").unwrap_or(0.0) / 2.0);
            t.position_y = Animated::constant(-pair("transform", "y").unwrap_or(0.0) / 2.0);
            t.rotation = Animated::constant(num(c, "rotation").unwrap_or(0.0));
            t.opacity = Animated::constant(num(c, "alpha").unwrap_or(1.0).clamp(0.0, 1.0));
            if let Some(f) = c.get("flip") {
                t.flip_h = flag(f, "horizontal").unwrap_or(false);
                t.flip_v = flag(f, "vertical").unwrap_or(false);
            }
        }
        t.fit = Fit::Contain;
        // Crop: the material's corners (0..1 of the source picture).
        if let Some(cr) = crop {
            let (l, tp) = (
                num(cr, "upper_left_x").unwrap_or(0.0),
                num(cr, "upper_left_y").unwrap_or(0.0),
            );
            let (r, b) = (
                1.0 - num(cr, "lower_right_x").unwrap_or(1.0),
                1.0 - num(cr, "lower_right_y").unwrap_or(1.0),
            );
            let ok = |v: f64| (0.0..1.0).contains(&v);
            if [l, tp, r, b].iter().all(|v| ok(*v))
                && l + r < 0.99
                && tp + b < 0.99
                && (l, tp, r, b) != (0.0, 0.0, 0.0, 0.0)
            {
                t.crop_left = Animated::constant(l);
                t.crop_top = Animated::constant(tp);
                t.crop_right = Animated::constant(r);
                t.crop_bottom = Animated::constant(b);
            }
        }
        for list in arr(seg, "common_keyframes") {
            let prop = text(list, "property_type");
            let map: fn(f64) -> f64;
            let targets: Vec<&mut Animated> = match prop {
                "KFTypePositionX" => {
                    map = |v| v / 2.0;
                    vec![&mut t.position_x]
                }
                "KFTypePositionY" => {
                    map = |v| -v / 2.0;
                    vec![&mut t.position_y]
                }
                "KFTypeRotation" => {
                    map = |v| v;
                    vec![&mut t.rotation]
                }
                "UNIFORM_SCALE" | "KFTypeUniformScale" => {
                    map = |v| v.clamp(0.01, 100.0);
                    vec![&mut t.scale_x, &mut t.scale_y]
                }
                "KFTypeScaleX" => {
                    map = |v| v.clamp(0.01, 100.0);
                    vec![&mut t.scale_x]
                }
                "KFTypeScaleY" => {
                    map = |v| v.clamp(0.01, 100.0);
                    vec![&mut t.scale_y]
                }
                "KFTypeAlpha" => {
                    map = |v| v.clamp(0.0, 1.0);
                    vec![&mut t.opacity]
                }
                _ => {
                    if !arr(list, "keyframe_list").is_empty() {
                        self.report.left_out("keyframes_other");
                    }
                    continue;
                }
            };
            let mut keys: Vec<Keyframe> = Vec::new();
            let mut eased = false;
            for k in arr(list, "keyframe_list") {
                let Some(v) = arr(k, "values")
                    .first()
                    .and_then(Value::as_f64)
                    .filter(|v| v.is_finite())
                else {
                    continue;
                };
                let at = Time::from_micros(num(k, "time_offset").unwrap_or(0.0).max(0.0) as i64)
                    .unwrap_or(Time::ZERO);
                let easing = match text(k, "curveType") {
                    "" | "Line" => Easing::Linear,
                    "Hold" => Easing::Hold,
                    _ => {
                        eased = true;
                        Easing::EASE_IN_OUT
                    }
                };
                keys.retain(|x| x.t != at);
                keys.push(Keyframe {
                    t: at,
                    v: map(v),
                    easing,
                });
            }
            keys.sort_by_key(|k| k.t);
            if keys.is_empty() {
                continue;
            }
            if eased {
                self.report.close("keyframe_easing");
            }
            for a in targets {
                a.value = keys[0].v;
                a.keys = keys.clone();
            }
        }
        t
    }

    /// Volume and fades of a segment that plays sound.
    fn audio(&mut self, seg: &Value) -> ClipAudio {
        let mut a = ClipAudio::default();
        let v = num(seg, "volume").unwrap_or(1.0).max(0.0);
        if v > f64::from(MAX_VOLUME) {
            self.report.close("volume_above_200");
        }
        a.volume = (v as f32).clamp(0.0, MAX_VOLUME);
        if let Some(f) = self.companion(seg, "audio_fades") {
            let t = |k: &str| {
                num(f, k)
                    .filter(|x| *x > 0.0)
                    .and_then(|x| Time::from_micros(x as i64))
                    .unwrap_or(Time::ZERO)
            };
            a.fade_in = t("fade_in_duration");
            a.fade_out = t("fade_out_duration");
        }
        if arr(seg, "common_keyframes").iter().any(|l| {
            text(l, "property_type") == "KFTypeVolume" && !arr(l, "keyframe_list").is_empty()
        }) {
            self.report.left_out("volume_keyframes");
        }
        a
    }

    /// Source in point and speed of a media segment, written into `clip`. `len_us`: the material's length (to mirror a reversed window).
    fn timing(&mut self, seg: &Value, clip: &mut Clip, len_us: Option<f64>) {
        let src = seg.get("source_timerange").filter(|s| s.is_object());
        let tgt = num(
            seg.get("target_timerange").unwrap_or(&Value::Null),
            "duration",
        )
        .unwrap_or(0.0);
        let s0 = src.and_then(|s| num(s, "start")).unwrap_or(0.0).max(0.0);
        let sd = src.and_then(|s| num(s, "duration")).filter(|d| *d > 0.0);
        let ratio = match (sd, tgt > 0.0) {
            (Some(sd), true) => sd / tgt,
            _ => num(seg, "speed").filter(|s| *s > 0.0).unwrap_or(1.0),
        };
        let n = (ratio * 1000.0).round().clamp(1.0, 1_000_000.0) as i64;
        let g = gcd(n, 1000);
        clip.speed = Rational {
            num: n / g,
            den: 1000 / g,
        };
        let speeds = self.companion(seg, "speeds");
        if speeds.is_some_and(|s| {
            num(s, "mode").unwrap_or(0.0) != 0.0
                || s.get("curve_speed").is_some_and(|c| !c.is_null())
        }) {
            self.report.close("speed_curve");
        }
        let reverse = flag(seg, "reverse").unwrap_or(false);
        if reverse {
            // CapCut plays a reversed copy; its source range counts from that copy's start, i.e. back from the original's end.
            let total = len_us.unwrap_or(s0 + sd.unwrap_or(tgt));
            let hi = Time::from_micros((total - s0).max(0.0) as i64).unwrap_or(Time::ZERO);
            clip.reverse = true;
            let len = clip.source_len().unwrap_or(Time::ZERO);
            clip.source_in = Time::from_ticks(-hi.ticks().max(len.ticks()));
            self.report.close("reverse");
        } else {
            clip.source_in = Time::from_micros(s0 as i64).unwrap_or(Time::ZERO);
        }
    }

    fn text_clip(&mut self, seg: &Value, mat: &Value, start: Time, duration: Time) -> Option<Clip> {
        let content = text(mat, "content");
        let parsed: Option<Value> = serde_json::from_str(content)
            .ok()
            .filter(|v: &Value| v.is_object());
        let words = match &parsed {
            Some(p) => text(p, "text").to_string(),
            None if !content.is_empty() => content.to_string(),
            None => [text(mat, "recognize_text"), text(mat, "base_content")]
                .into_iter()
                .find(|s| !s.is_empty())
                .unwrap_or("")
                .to_string(),
        };
        if words.trim().is_empty() {
            return None;
        }
        let styles = parsed.as_ref().map(|p| arr(p, "styles")).unwrap_or(&[]);
        let s0 = styles.first().unwrap_or(&Value::Null);
        if styles.len() > 1 {
            self.report.close("text_ranges");
        }
        let mut tc = TextContent::new(&words.chars().take(MAX_TEXT_CHARS).collect::<String>());
        let fill = s0
            .get("fill")
            .and_then(|f| f.get("content"))
            .and_then(|c| c.get("solid"))
            .and_then(|s| s.get("color"))
            .and_then(rgb);
        tc.colour = fill
            .or_else(|| hex(text(mat, "text_color")))
            .unwrap_or([255, 255, 255]);
        let size = num(s0, "size")
            .or_else(|| num(mat, "font_size"))
            .filter(|s| *s > 0.0)
            .unwrap_or(15.0);
        tc.size = (size * EM_PER_CAPCUT_SIZE * self.width.min(self.height) / self.height)
            .clamp(MIN_TEXT_SIZE, MAX_TEXT_SIZE);
        tc.align = match num(mat, "alignment")
            .or_else(|| num(mat, "text_alignment"))
            .map(|a| a as i64)
        {
            Some(0) => TextAlign::Left,
            Some(2) => TextAlign::Right,
            _ => TextAlign::Center,
        };
        let font = format!(
            "{} {} {}",
            text(mat, "font_name"),
            text(mat, "font_title"),
            s0.get("font")
                .map(|f| text(f, "path"))
                .unwrap_or(text(mat, "font_path"))
        )
        .to_lowercase();
        tc.font = if [
            "bebas",
            "impact",
            "anton",
            "oswald",
            "display",
            "league gothic",
        ]
        .iter()
        .any(|w| font.contains(w))
        {
            TextFont::Display
        } else if font.contains("serif") && !font.contains("sans")
            || [
                "lora", "georgia", "times", "garamond", "playfair", "song", "宋", "明朝",
            ]
            .iter()
            .any(|w| font.contains(w))
        {
            TextFont::Serif
        } else {
            TextFont::Sans
        };
        tc.line_spacing = (1.2 + num(mat, "line_spacing").unwrap_or(0.0)).clamp(0.5, 4.0);
        tc.letter_spacing = (num(mat, "letter_spacing").unwrap_or(0.0) * 0.05).clamp(-0.5, 2.0);
        // Outline: the style's strokes, else the material's border.
        let stroke = arr(s0, "strokes").first().map(|s| {
            let c = s
                .get("content")
                .and_then(|c| c.get("solid"))
                .and_then(|x| x.get("color"))
                .and_then(rgb)
                .unwrap_or([0, 0, 0]);
            (c, num(s, "width").unwrap_or(0.08))
        });
        let stroke = stroke.or_else(|| {
            let w = num(mat, "border_width").unwrap_or(0.0);
            hex(text(mat, "border_color"))
                .filter(|_| w > 0.0 && num(mat, "border_alpha").unwrap_or(1.0) > 0.0)
                .map(|c| (c, w))
        });
        tc.stroke = stroke
            .filter(|(_, w)| *w > 0.0)
            .map(|(colour, w)| TextStroke {
                colour,
                width: w.clamp(0.0, 0.3),
            });
        if flag(mat, "has_shadow").unwrap_or(false) {
            let dist = (num(mat, "shadow_distance").unwrap_or(5.0) / 40.0).clamp(0.0, 1.0);
            let angle = num(mat, "shadow_angle").unwrap_or(-45.0).to_radians();
            tc.shadow = Some(TextShadow {
                colour: hex(text(mat, "shadow_color")).unwrap_or([0, 0, 0]),
                opacity: num(mat, "shadow_alpha").unwrap_or(0.8).clamp(0.0, 1.0),
                offset_x: (dist * angle.cos()).clamp(-1.0, 1.0),
                offset_y: (-dist * angle.sin()).clamp(-1.0, 1.0),
                blur: num(mat, "shadow_smoothing").unwrap_or(0.5).clamp(0.0, 1.0),
            });
        }
        let bg_alpha = num(mat, "background_alpha").unwrap_or(1.0);
        if let Some(c) = hex(text(mat, "background_color"))
            .filter(|_| bg_alpha > 0.0 && !text(mat, "background_color").ends_with("00"))
        {
            tc.background = Some(TextBox {
                colour: c,
                opacity: bg_alpha.clamp(0.0, 1.0),
                padding: 0.3,
            });
        }
        // Animations in, out and looping.
        if let Some(anim) = self.companion(seg, "material_animations") {
            let mut m = TextMotion::default();
            for a in arr(anim, "animations") {
                let name = text(a, "name");
                let d = Time::from_micros(num(a, "duration").unwrap_or(500_000.0).max(1.0) as i64)
                    .map(|t| Time::from_ticks(t.ticks().clamp(1, MAX_MOTION_TICKS)))
                    .unwrap_or(Time::from_ticks(1));
                let mo = Motion {
                    preset: names::motion(name),
                    by: MotionUnit::Whole,
                    duration: d,
                };
                match text(a, "type") {
                    "in" => m.enter = Some(mo),
                    "out" => m.out = Some(mo),
                    "group" | "loop" => m.repeat = Some(mo),
                    _ => continue,
                }
                if !names::motion_known(name) {
                    self.report.close("text_animation");
                }
            }
            if m.enter.is_some() || m.out.is_some() || m.repeat.is_some() {
                tc.motion = Some(m);
            }
        }
        if tc.validate().is_err() {
            tc = TextContent::new(&tc.text);
        }
        let mut clip = base_clip(self.ids, MediaId::NONE, start, duration);
        clip.transform = Box::new(self.transform(seg, None));
        clip.text = Some(Box::new(tc));
        self.report.titles += 1;
        Some(clip)
    }

    /// An effect or filter segment as an adjustment layer carrying the matched built-in.
    fn layer_clip(
        &mut self,
        seg: &Value,
        mat: &Value,
        start: Time,
        duration: Time,
        filter: bool,
    ) -> Option<Clip> {
        let name = text(mat, "name");
        let id = if filter {
            names::filter(name)
        } else {
            names::effect(name)
        };
        let Some(fx) = id.and_then(app_fx::builtin) else {
            self.report
                .left_out(if filter { "filter" } else { "effect" });
            return None;
        };
        let _ = seg;
        let mut clip = base_clip(self.ids, MediaId::NONE, start, duration);
        clip.adjustment = true;
        clip.effects.push(EffectInstance::new(
            EffectId::new(self.ids),
            &fx.manifest.id,
            &fx.manifest.version,
            &[],
        ));
        self.report.effects += 1;
        self.report.close(if filter { "filter" } else { "effect" });
        Some(clip)
    }
}

/// One CapCut track's segments, in time order, each with the OverCut clip it became (if any): `(track in its lanes, clip index)`.
type Placed<'a> = Vec<(&'a Value, Option<(usize, usize)>)>;

/// The OverCut tracks of one CapCut track: the first, plus one more for each clip that would overlap (CapCut never overlaps clips on a track,
/// but tool-written drafts do).
struct Lanes {
    kind: TrackKind,
    name: String,
    tracks: Vec<Track>,
}

impl Lanes {
    fn new(ids: &mut impl IdSource, kind: TrackKind, name: &str) -> Lanes {
        Lanes {
            kind,
            name: name.to_string(),
            tracks: vec![new_track(ids, kind, name)],
        }
    }

    /// Puts `clip` (which starts no earlier than every clip put before it) on the first track where it fits.
    fn put(&mut self, ids: &mut impl IdSource, clip: Clip, report: &mut Report) -> (usize, usize) {
        let fits =
            |t: &Track| t.clips.last().and_then(Clip::end).unwrap_or(Time::ZERO) <= clip.start;
        let lane = match self.tracks.iter().position(fits) {
            Some(i) => i,
            None => {
                report.close("overlap");
                let n = self.tracks.len() + 1;
                self.tracks
                    .push(new_track(ids, self.kind, &format!("{} {n}", self.name)));
                n - 1
            }
        };
        self.tracks[lane].clips.push(clip);
        (lane, self.tracks[lane].clips.len() - 1)
    }

    fn into_tracks(self) -> impl Iterator<Item = Track> {
        self.tracks.into_iter().filter(|t| !t.clips.is_empty())
    }
}

/// The track's own name, else a default.
fn label_or(label: &str, dflt: String) -> String {
    if label.trim().is_empty() {
        dflt
    } else {
        label.to_string()
    }
}

/// Segments of a track sorted by their start.
fn segments(track: &Value) -> Vec<&Value> {
    let mut s: Vec<&Value> = arr(track, "segments").iter().collect();
    s.sort_by(|a, b| {
        let k = |v: &Value| {
            v.get("target_timerange")
                .and_then(|r| num(r, "start"))
                .unwrap_or(0.0)
        };
        k(a).total_cmp(&k(b))
    });
    s
}

pub(crate) fn convert(draft: &Draft, ids: &mut impl IdSource) -> Result<Imported, ImportError> {
    let d = &draft.doc;
    let canvas = d.get("canvas_config").unwrap_or(&Value::Null);
    let even = |v: Option<f64>, dflt: u32| {
        v.filter(|x| *x >= 16.0 && *x <= 16384.0)
            .map(|x| (x as u32) & !1)
            .unwrap_or(dflt)
    };
    let (width, height) = (
        even(num(canvas, "width"), 1920),
        even(num(canvas, "height"), 1080),
    );
    let fps = frame_rate(num(d, "fps").unwrap_or(30.0));

    let mut materials: HashMap<&str, (&str, &Value)> = HashMap::new();
    if let Some(m) = d.get("materials").and_then(Value::as_object) {
        for (kind, list) in m {
            for item in list.as_array().map(Vec::as_slice).unwrap_or(&[]) {
                if let Some(id) = item.get("id").and_then(Value::as_str) {
                    materials.insert(id, (kind.as_str(), item));
                }
            }
        }
    }
    let platform = d.get("platform").unwrap_or(&Value::Null);
    let app = match (text(platform, "app_source"), text(platform, "app_version")) {
        (_, "") => String::new(),
        ("lv", v) => format!("JianYing {v}"),
        (_, v) => format!("CapCut {v}"),
    };

    let mut cx = Ctx {
        ids,
        fps,
        width: f64::from(width),
        height: f64::from(height),
        materials,
        media: Vec::new(),
        media_by_key: HashMap::new(),
        report: Report {
            app,
            file: draft.file.clone(),
            ..Report::default()
        },
    };
    let mut visual: Vec<Track> = Vec::new();
    let mut sound_of_video: Vec<Track> = Vec::new();
    let mut sound: Vec<Track> = Vec::new();
    let mut background: Option<Background> = None;
    let (mut nv, mut na, mut nt) = (0, 0, 0);

    for cc in arr(d, "tracks") {
        let kind = text(cc, "type");
        let label = text(cc, "name");
        let segs = segments(cc);
        match kind {
            "video" => {
                nv += 1;
                let vname = label_or(label, format!("V{nv}"));
                let mut vt = Lanes::new(cx.ids, TrackKind::Video, &vname);
                let mut at = Lanes::new(cx.ids, TrackKind::Audio, &format!("{vname} sound"));
                let mut placed: Placed = Vec::new();
                for seg in segs {
                    let mut idx = None;
                    if flag(seg, "visible") == Some(false) {
                        cx.report.left_out("hidden_clip");
                    } else if let (Some((start, dur)), Some((mk, mat))) =
                        (place(seg, cx.fps), cx.material(text(seg, "material_id")))
                    {
                        if mk != "videos" {
                            cx.report.left_out(if mk == "stickers" {
                                "sticker"
                            } else {
                                "other_clip"
                            });
                        } else {
                            let photo = text(mat, "type") == "photo";
                            let kind = if photo {
                                MediaKind::Image
                            } else {
                                MediaKind::Video
                            };
                            let media = cx.media_for(mat, kind);
                            let mut clip = base_clip(cx.ids, media, start, dur);
                            if !photo {
                                cx.timing(seg, &mut clip, num(mat, "duration"));
                            }
                            clip.transform = Box::new(cx.transform(seg, mat.get("crop")));
                            if arr(seg, "extra_material_refs")
                                .iter()
                                .filter_map(Value::as_str)
                                .any(|r| cx.material(r).is_some_and(|(k, _)| k == "masks"))
                            {
                                cx.report.left_out("mask");
                            }
                            if cx
                                .companion(seg, "material_animations")
                                .is_some_and(|a| !arr(a, "animations").is_empty())
                            {
                                cx.report.left_out("clip_animation");
                            }
                            if background.is_none() {
                                if let Some(c) = cx.companion(seg, "canvases") {
                                    background = match text(c, "type") {
                                        "canvas_blur" => Some(Background {
                                            mode: BackgroundMode::Blur,
                                            blur: (num(c, "blur").unwrap_or(0.375).clamp(0.0, 1.0)
                                                * 100.0)
                                                .round()
                                                as u8,
                                            ..Background::default()
                                        }),
                                        "canvas_color" => {
                                            hex(text(c, "color")).map(|colour| Background {
                                                mode: BackgroundMode::Colour,
                                                colour,
                                                ..Background::default()
                                            })
                                        }
                                        "canvas_image" => {
                                            cx.report.left_out("background_image");
                                            None
                                        }
                                        _ => None,
                                    };
                                }
                            }
                            // The video's own sound goes on the sound track under it, linked to the picture.
                            let has_sound =
                                !photo && flag(mat, "has_audio") != Some(false) && !clip.reverse;
                            if has_sound {
                                let link = LinkId::new(cx.ids);
                                let mut snd = base_clip(cx.ids, media, clip.start, clip.duration);
                                snd.source_in = clip.source_in;
                                snd.speed = clip.speed;
                                snd.audio = cx.audio(seg);
                                snd.link = Some(link);
                                clip.link = Some(link);
                                at.put(cx.ids, snd, &mut cx.report);
                            }
                            idx = Some(vt.put(cx.ids, clip, &mut cx.report));
                            cx.report.clips += 1;
                        }
                    }
                    placed.push((seg, idx));
                }
                transitions(&mut cx, &placed, &mut vt.tracks);
                let mut v: Vec<Track> = vt.tracks;
                if v.len() > 1 {
                    v.retain(|t| !t.clips.is_empty());
                }
                visual.extend(v);
                sound_of_video.extend(at.into_tracks());
            }
            "audio" => {
                na += 1;
                let mut t =
                    Lanes::new(cx.ids, TrackKind::Audio, &label_or(label, format!("A{na}")));
                for seg in segs {
                    let (Some((start, dur)), Some((mk, mat))) =
                        (place(seg, cx.fps), cx.material(text(seg, "material_id")))
                    else {
                        continue;
                    };
                    if mk != "audios" && mk != "videos" {
                        cx.report.left_out("other_clip");
                        continue;
                    }
                    let media = cx.media_for(
                        mat,
                        if mk == "videos" {
                            MediaKind::Video
                        } else {
                            MediaKind::Audio
                        },
                    );
                    let mut clip = base_clip(cx.ids, media, start, dur);
                    cx.timing(seg, &mut clip, num(mat, "duration"));
                    if clip.reverse {
                        // A reversed sound plays silent in OverCut: keep the clip forward over the same window.
                        let (lo, _) = clip.source_window().unwrap_or((Time::ZERO, Time::ZERO));
                        clip.reverse = false;
                        clip.source_in = lo;
                    }
                    clip.audio = cx.audio(seg);
                    t.put(cx.ids, clip, &mut cx.report);
                    cx.report.sounds += 1;
                }
                sound.extend(t.into_tracks());
            }
            "text" | "subtitle" => {
                nt += 1;
                let mut t = Lanes::new(cx.ids, TrackKind::Text, &label_or(label, format!("T{nt}")));
                for seg in segs {
                    let (Some((start, dur)), Some((mk, mat))) =
                        (place(seg, cx.fps), cx.material(text(seg, "material_id")))
                    else {
                        continue;
                    };
                    if mk != "texts" {
                        cx.report.left_out(if mk == "stickers" {
                            "sticker"
                        } else {
                            "other_clip"
                        });
                        continue;
                    }
                    if let Some(c) = cx.text_clip(seg, mat, start, dur) {
                        t.put(cx.ids, c, &mut cx.report);
                    }
                }
                visual.extend(t.into_tracks());
            }
            "effect" | "filter" => {
                let mut t = Lanes::new(
                    cx.ids,
                    TrackKind::Video,
                    if kind == "filter" {
                        "Filters"
                    } else {
                        "Effects"
                    },
                );
                for seg in segs {
                    let (Some((start, dur)), Some((mk, mat))) =
                        (place(seg, cx.fps), cx.material(text(seg, "material_id")))
                    else {
                        continue;
                    };
                    let is_filter =
                        kind == "filter" || text(mat, "type") == "filter" || mk == "effects";
                    if let Some(c) = cx.layer_clip(seg, mat, start, dur, is_filter) {
                        t.put(cx.ids, c, &mut cx.report);
                    }
                }
                visual.extend(t.into_tracks());
            }
            "sticker" => cx.report.left_out_n("sticker", segs.len() as u32),
            _ => cx.report.left_out_n("other_clip", segs.len() as u32),
        }
    }

    if visual.iter().chain(&sound).all(|t| t.clips.is_empty()) {
        return Err(ImportError::Empty);
    }
    // OverCut keeps a video and an audio track even when empty (the editor's shape).
    if !visual.iter().any(|t| t.kind == TrackKind::Video) {
        visual.insert(0, new_track(cx.ids, TrackKind::Video, "V1"));
    }
    if sound_of_video.is_empty() && sound.is_empty() {
        sound.push(new_track(cx.ids, TrackKind::Audio, "A1"));
    }
    let name = draft
        .name
        .clone()
        .or_else(|| Some(text(d, "name").to_string()).filter(|n| !n.trim().is_empty()))
        .unwrap_or_else(|| "CapCut project".to_string());
    let project = Project {
        schema_version: SCHEMA_VERSION,
        id: ProjectId::new(cx.ids),
        name: name.trim().to_string(),
        media: std::mem::take(&mut cx.media),
        sequences: vec![Sequence {
            id: SequenceId::new(cx.ids),
            name: "Sequence 1".to_string(),
            frame_rate: fps,
            resolution: Resolution { width, height },
            // CapCut's canvas was chosen in CapCut: adding media must not reshape it.
            size_fixed: true,
            rate_fixed: true,
            sample_rate: 48_000,
            tracks: visual
                .into_iter()
                .chain(sound_of_video)
                .chain(sound)
                .collect(),
            markers: Vec::new(),
            range: None,
            loop_range: false,
            background: background.unwrap_or_default(),
        }],
    };
    project
        .validate()
        .map_err(|e| ImportError::BadProject(e.to_string()))?;
    Ok(Imported {
        project,
        report: cx.report,
    })
}

/// A CapCut transition belongs to the clip before the cut; OverCut's belongs to the clip after it (and plays over its start).
fn transitions<I: IdSource>(cx: &mut Ctx<'_, I>, placed: &Placed, tracks: &mut [Track]) {
    for (i, (seg, from)) in placed.iter().enumerate() {
        let Some(tr) = cx.companion(seg, "transitions") else {
            continue;
        };
        let next = placed.get(i + 1).and_then(|(_, to)| *to);
        let (Some((la, from)), Some((lb, to))) = (*from, next) else {
            cx.report.left_out("transition");
            continue;
        };
        if la != lb || tracks[la].clips[from].end() != Some(tracks[lb].clips[to].start) {
            cx.report.left_out("transition");
            continue;
        }
        let track = &mut tracks[la];
        let b = &track.clips[to];
        let id = names::transition(text(tr, "name"));
        let Some(fx) = app_fx::builtin(id) else {
            cx.report.left_out("transition");
            continue;
        };
        let d = Time::from_micros(num(tr, "duration").unwrap_or(500_000.0) as i64)
            .unwrap_or(Time::ZERO);
        let d = Time::from_ticks(d.ticks().clamp(1, b.duration.ticks()));
        track.clips[to].transition = Some(Box::new(ClipTransition {
            effect: fx.manifest.id.clone(),
            version: fx.manifest.version.clone(),
            duration: d,
            easing: Easing::Linear,
            values: Vec::new(),
        }));
        cx.report.transitions += 1;
        cx.report.close("transition");
    }
}
