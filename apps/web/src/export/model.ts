/** Export dialog logic with no React and no DOM: presets, sizes, bitrates, the size estimate, formatting, the remembered choice, and error mapping.
 *  Unit-tested in tests/unit/export-dialog.test.ts. Rules: docs/features/export-dialog.md. */
import { ExportError, LOUDNESS_TARGETS, type LoudnessTargetId, type DesktopCodecs, type ExportErrorCode, type ExportFormatId, type ExportFormatOption, type ExportFailureDetail, type ExportFormats, type ExportSettings } from "@app/engine-client";
import { estimateImageBytes, imageWarnings, type ImageFormatId, type ImageFormatOption, type ImageSample } from "@app/engine-client";
import type { AudioExportFormat } from "@app/engine-client";

export type PresetId = "original" | "youtube" | "vertical" | "x" | "facebook" | "whatsapp" | "discord" | "small";
export type QualityId = "high" | "medium" | "low";
export const PRESET_IDS: readonly PresetId[] = ["original", "youtube", "vertical", "x", "facebook", "whatsapp", "discord", "small"];
/** Audit 2 (L3): the tiles in the order this project needs them: for a tall project "TikTok / Reels / Shorts" comes right after Original, so the tile
 *  people look for leads (and names the merged tile; YouTube is then listed under it). */
export const presetOrder = (src: Pick<Source, "width" | "height">): readonly PresetId[] => {
  // Lane L (N5, A19): WhatsApp is where most of these files go, so it is the next tile after the one a project starts on (on a phone it is then on the
  // first screen, with no scroll).
  const lead: PresetId[] = src.height > src.width ? ["original", "vertical", "whatsapp"] : ["original", "youtube", "whatsapp"];
  return [...lead, ...PRESET_IDS.filter((id) => !lead.includes(id))];
};
/** The tile a first export (nothing remembered) opens on: a tall project starts on TikTok / Reels / Shorts (audit 3, O25) unless that would enlarge it
 *  (a 720x1280 project would come out 1080x1920 with no new detail: A19, N5, D19), then on Original. A wide project starts on Original. */
export const firstPreset = (src: Source): PresetId =>
  src.height > src.width && !presetEnlarges(src, PLATFORMS.vertical?.short ?? 0) ? "vertical" : "original";
export const QUALITIES: readonly QualityId[] = ["high", "medium", "low"];
/** Video bitrate as a share of the default for the size (ADR 0004: bits per pixel). */
export const QUALITY_FACTOR: Record<QualityId, number> = { high: 1, medium: 0.6, low: 0.35 };

export interface Source {
  width: number;
  height: number;
  /** Frames per second of the project. */
  fps: number;
  seconds: number;
  /** The project's name, for the saved file's name (empty: the dated default). */
  name?: string;
  /** The sequence's in/out range in seconds, when one is set (W3-5: picture exports default to it). */
  range?: { start: number; end: number };
}

/** What the person chose, whether from a preset chip or the Advanced section. `null` size/fps/format = "same as the project" / "best this device can do". */
export interface Choice {
  width: number;
  height: number;
  /** Whole frames per second to export at, or null for the project's own rate. */
  fps: number | null;
  format: ExportFormatId | "auto";
  quality: QualityId;
  /** A size the file should stay under (platform upload cap): the video bitrate is lowered to aim at it. Dropped by any Advanced edit. */
  capBytes?: number;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** `short` pixels on the short side, same shape, never bigger than the project (no pointless upscaling). `null` = the project's own size. */
export function scaledSize(src: Pick<Source, "width" | "height">, short: number | null, up = false): { width: number; height: number } {
  const s = Math.min(src.width, src.height);
  if (short === null || (short >= s && !up)) return { width: even(src.width), height: even(src.height) };
  const k = short / s;
  return { width: even(src.width * k), height: even(src.height * k) };
}

/** Plain names of the standard sizes, by short side (UX r17 M2.1-UX-16): "4K", "1440p", "1080p"... */
export const RESOLUTION_STEPS = [2160, 1440, 1080, 720, 480] as const;
export const resolutionName = (short: number): string => (short === 2160 ? "4K" : `${short}p`);

/**
 * The sizes Export offers (UX r17 M2.1-UX-16, EP-19): the standard steps up to the project's size, plus 1080p for a smaller project, biggest first.
 * The project's own size is always one of them and is marked (`project`); a project whose short side is not a standard step (e.g. 1350) is its own row
 * named by that side. `short` null = the project's own size (what the remembered choice and the presets use).
 */
export function resolutionSteps(src: Pick<Source, "width" | "height">): { short: number | null; name: string; project: boolean; up?: boolean; width: number; height: number }[] {
  const s = Math.min(src.width, src.height);
  const own = { short: null, name: resolutionName(s), project: true, ...scaledSize(src, null) };
  const below = RESOLUTION_STEPS.filter((step) => step < s).map((step) => ({ short: step, name: resolutionName(step), project: false, ...scaledSize(src, step) }));
  // EP-19: a project smaller than 1080p also offers 1080p (made larger), as people upload 1080p and every phone editor offers it. Not above 1080p:
  // a bigger file with no more detail.
  const above = s < UPSCALE_TO ? [{ short: UPSCALE_TO, name: resolutionName(UPSCALE_TO), project: false, up: true, ...scaledSize(src, UPSCALE_TO, true) }] : [];
  return [...above, own, ...below];
}
/** The one size offered above a smaller project's own (EP-19). */
export const UPSCALE_TO = 1080;

/** Frame rates the Advanced section offers (UX r17 M2.1-UX-16): the usual five, plus the project's own when it is none of them (23.976, 29.97, 120...).
 *  null = the project's own rate. A rate above the project's repeats frames (the engine samples the timeline at the output rate): offered, as people expect 60. */
export const FPS_STEPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60] as const;
/** M5P-19: the broadcast rates are 24000/1001, 30000/1001 and 60000/1001, not 23.976 and friends: the engine gets the exact fraction. */
export function frameRateOf(fps: number): { num: number; den: number } {
  const frac = [[23.976, 24000], [29.97, 30000], [59.94, 60000]].find(([r]) => Math.abs(r! - fps) < 0.002);
  return frac ? { num: frac[1]!, den: 1001 } : { num: Math.round(fps), den: 1 };
}
/** A frame rate as people write it: "25", "23.976", "29.97". */
export const formatFps = (fps: number): string => String(Number(fps.toFixed(3)));
export function fpsSteps(srcFps: number): (number | null)[] {
  const own = FPS_STEPS.find((f) => Math.abs(f - srcFps) < 0.01);
  return own === undefined ? [null, ...FPS_STEPS] : FPS_STEPS.map((f) => (f === own ? null : f));
}

/**
 * Platform limits the presets use. The sourced figures and their "last checked" dates live in ONE table: docs/features/export.md
 * ("Platform limits"). Change a number there and here together. `capBytes` is what we aim under (decimal MB, as the platforms count),
 * `maxSeconds` only drives a warning (a longer video is not cut). Where sources disagree we use the lowest figure reported.
 */
export interface PlatformSpec {
  /** Short side to export at (never enlarged). */
  short: number;
  fpsMax: number;
  capBytes?: number;
  maxSeconds?: number;
  /** A fixed 9:16 frame (the project is fitted inside it with bars, never cropped). */
  tall?: boolean;
}
export const PLATFORMS: Partial<Record<PresetId, PlatformSpec>> = {
  youtube: { short: 1080, fpsMax: 60 },
  vertical: { short: 1080, fpsMax: 60, tall: true },
  x: { short: 1080, fpsMax: 60, capBytes: 512_000_000, maxSeconds: 140 },
  /** Feed and Reels share one spec: Full HD, no cap used (reported 10 GB / 240 min is out of reach), and the shape is kept (Reels framing is TL-24). */
  facebook: { short: 1080, fpsMax: 60 },
  whatsapp: { short: 720, fpsMax: 30, capBytes: 16_000_000 },
  discord: { short: 720, fpsMax: 30, capBytes: 10_000_000 },
};

/** Share of a cap the video aims for: the encoder is variable-rate and the container adds overhead, so aim under, not at, the limit. */
export const CAP_MARGIN = 0.9;
/** Below this many bits per pixel per frame a picture stops being watchable (H.264 "Medium" is 0.06): step the size down instead of the quality. */
export const MIN_BPP = 0.05;
const CAP_AUDIO_BPS = 192_000; // worst case (AAC), so the choice does not depend on the codec picked later

// W5-6: the shown estimate (target plus `ESTIMATE_MARGIN`) lands at CAP_MARGIN of the cap, so the target itself is that much lower.
const capVideoBps = (capBytes: number, seconds: number, audioBps: number) =>
  Math.max(0, (((capBytes * CAP_MARGIN - ESTIMATE_MARGIN.bytes) / ESTIMATE_MARGIN.factor / learnedOvershoot) * 8) / Math.max(0.1, seconds) - audioBps);

/**
 * M5 lane AI (Discord's first try landed just over 10 MB on very detailed video): the share this device's encoder overshot the bitrate it was asked for at
 * the last capped export, kept between 1 and `LEARNED_MAX`. The next capped choice aims that much lower, so its first try lands under the cap and the
 * re-encode (M5F-1) is not needed again. 1 until a capped export has been measured: normal exports are never made smaller than needed, and an easy
 * clip's measurement lets the allowance fall back (`learnOvershoot`).
 */
export const LEARNED_MAX = 1.4;
export const OVERSHOOT_KEY = "overcut.export.overshoot";
let learnedOvershoot = 1;
try { const v = Number(typeof localStorage === "undefined" ? NaN : localStorage.getItem(OVERSHOOT_KEY)); if (Number.isFinite(v)) learnedOvershoot = Math.min(LEARNED_MAX, Math.max(1, v)); } catch { /* storage unavailable: start at 1 */ }
export const overshootNow = (): number => learnedOvershoot;
export const setLearnedOvershoot = (x: number): void => { learnedOvershoot = Number.isFinite(x) ? Math.min(LEARNED_MAX, Math.max(1, x)) : 1; };
/** The allowance after a capped file of `actualBytes` was made from a request of `videoBps`: it rises at once to what was measured and halves its way back down. */
export function learnOvershoot(prev: number, actualBytes: number, videoBps: number, audioBps: number, seconds: number): number {
  const requested = (videoBps * Math.max(0.1, seconds)) / 8;
  const took = actualBytes - (audioBps * Math.max(0.1, seconds)) / 8 - ESTIMATE_MARGIN.bytes;
  if (requested <= 0 || took <= 0) return prev;
  const ratio = Math.min(LEARNED_MAX, Math.max(1, took / requested));
  return ratio >= prev ? ratio : Math.max(1, (prev + ratio) / 2);
}

/**
 * M5 lane AK (FU-33): a brand-new device has no learned allowance, so its first very detailed capped export overshot and was made twice. Before that first
 * try a short probe encodes a few seconds of the project at the real bitrate and size; its overshoot (`probeOvershoot`) sets the allowance and the bitrate of
 * the real try, so it lands under the cap at once. The probe runs only while nothing is learned yet: after one capped export the stored allowance does the job.
 * A probe window starts with a keyframe, so it reads a little high: a result at or under `PROBE_NOISE` counts as no overshoot (normal exports stay as big as they may be).
 */
export const PROBE_SECONDS = 1.5;
export const PROBE_NOISE = 1.06;
/** At or below this bitrate the choice is already at the floor (a cap nothing can meet): lowering it further changes nothing, so the probe would only cost time. */
export const PROBE_FLOOR_BPS = 150_000;
/** A project this short is simply made and, if needed, made again: the probe would cost as much as the export. */
export const PROBE_MIN_SECONDS = 6;
/** Frame ranges `[start, end)` of the probe windows at an output `fps`: one-third and two-thirds into the project, so a clip whose middle is busy and one whose end is busy are both seen. */
export function probeWindows(seconds: number, fps: number): Array<{ startFrame: number; endFrame: number }> {
  if (!(seconds >= PROBE_MIN_SECONDS) || !(fps > 0)) return [];
  const len = Math.max(1, Math.round(PROBE_SECONDS * fps));
  return [1 / 3, 2 / 3].map((at) => {
    const startFrame = Math.max(0, Math.round(seconds * at * fps));
    return { startFrame, endFrame: startFrame + len };
  });
}
/** The overshoot one probe file shows: video bytes made over video bytes asked for (1 to `LEARNED_MAX`; at or under `PROBE_NOISE` it is 1). */
export function probeOvershoot(actualBytes: number, videoBps: number, audioBps: number, seconds: number): number {
  const requested = (videoBps * Math.max(0.1, seconds)) / 8;
  const took = actualBytes - (audioBps * Math.max(0.1, seconds)) / 8 - ESTIMATE_MARGIN.bytes;
  if (requested <= 0 || took <= 0) return 1;
  const r = Math.min(LEARNED_MAX, took / requested);
  return r <= PROBE_NOISE ? 1 : r;
}

/**
 * Audit 2 (L2-L4): a Full HD platform preset (YouTube, TikTok / Reels / Shorts, Facebook, X) makes a 480p-to-1080p project Full HD, as CapCut does: people
 * pick "TikTok" to get the 1080x1920 those apps expect, and a phone's 720p clip used to come out 720p from every tile. "Original" and "Small file" never
 * enlarge, and a tiny project (under 480p) is not blown up.
 */
export const presetEnlarges = (src: Pick<Source, "width" | "height">, short: number): boolean => {
  const s = Math.min(src.width, src.height);
  return short === UPSCALE_TO && s < short && s >= UPSCALE_FROM;
};
/** The smallest project short side a Full HD preset enlarges. */
export const UPSCALE_FROM = 480;

/** The preset's concrete choice for this project. Presets shrink a bigger project; a Full HD platform preset also enlarges a 480p-1080p one (`presetEnlarges`).
 *  A capped preset also steps the size down until the cap leaves a watchable bitrate. */
export function presetChoice(id: PresetId, src: Source): Choice {
  if (id === "original") return { ...scaledSize(src, null), fps: null, format: "auto", quality: "high" };
  if (id === "small") return { ...scaledSize(src, 720), fps: src.fps > 30.01 ? 30 : null, format: "auto", quality: "medium" };
  const p = PLATFORMS[id]!;
  const fps = src.fps > p.fpsMax + 0.01 ? p.fpsMax : null;
  const rate = fps ?? src.fps;
  if (p.tall) {
    // A 9:16 frame as wide as the project allows, at most 1080 wide. A different shape is placed inside it (bars; reframing comes later).
    const w = even(presetEnlarges(src, p.short) ? p.short : Math.min(p.short, src.width));
    return { width: w, height: even((w * 16) / 9), fps, format: "auto", quality: "high" };
  }
  const up = presetEnlarges(src, p.short);
  let size = scaledSize(src, p.short, up);
  if (p.capBytes) {
    const budget = capVideoBps(p.capBytes, src.seconds, CAP_AUDIO_BPS);
    const steps = [p.short, 720, 480, 360, 240].filter((s) => s <= p.short);
    for (const short of [...new Set(steps)]) {
      size = scaledSize(src, short, up && short === p.short);
      if (budget / (size.width * size.height * rate) >= MIN_BPP) break; // the last step stays when nothing reaches it
    }
  }
  return { ...size, fps, format: "auto", quality: "high", ...(p.capBytes ? { capBytes: p.capBytes } : null) };
}

/** What a preset writes, as one comparable string: two presets with the same key give the same file for this project. */
export const presetKey = (c: Choice): string => [c.width, c.height, c.fps ?? "same", c.format, c.quality, c.capBytes ?? "nocap"].join("|");

/**
 * Presets that would give the same file for this project are one choice: the first of each group (in `ids` order) is shown, the others are listed
 * under it (`same`). A 720p project exported as "YouTube 1080p" is just "Original" with another name, so offering both made the choice look real when it was not.
 */
export function mergePresets(ids: readonly PresetId[], src: Source): { id: PresetId; same: PresetId[] }[] {
  const out: { id: PresetId; same: PresetId[]; key: string }[] = [];
  for (const id of ids) {
    const key = presetKey(presetChoice(id, src));
    const hit = out.find((g) => g.key === key);
    if (hit) hit.same.push(id);
    else out.push({ id, same: [], key });
  }
  return out.map(({ id, same }) => ({ id, same }));
}

/** The same choice without a platform's size cap (any manual change makes it a custom choice). */
export function withoutCap(c: Choice): Choice {
  const out = { ...c };
  delete out.capBytes;
  return out;
}

/** True when the picture's shape differs from the preset's fixed frame, so it will be placed inside it with bars (only 9:16 presets have one). */
export function needsBars(id: PresetId, src: Pick<Source, "width" | "height">): boolean {
  if (!PLATFORMS[id]?.tall) return false;
  return Math.abs(src.width / src.height - 9 / 16) > 0.02;
}

/** Warnings for a choice: over a platform's duration limit, or too long for its size cap even at the lowest bitrate. Pure; the UI shows them next to the estimate. */
export interface PresetWarning { key: "export.warn.duration" | "export.warn.cap"; values: Record<string, string | number> }
export function presetWarnings(id: PresetId | "custom", c: Choice, src: Source, f: ExportFormatOption, locale?: string): PresetWarning[] {
  const out: PresetWarning[] = [];
  const p = id === "custom" ? undefined : PLATFORMS[id];
  if (p?.maxSeconds && src.seconds > p.maxSeconds) out.push({ key: "export.warn.duration", values: { limit: formatClock(p.maxSeconds), length: formatClock(src.seconds) } });
  if (c.capBytes) {
    const est = estimateBytes(c, src, f);
    if (est > c.capBytes) out.push({ key: "export.warn.cap", values: { cap: formatBytes(c.capBytes, locale), size: formatBytes(est, locale) } });
  }
  return out;
}

/** Frame rate the export actually runs at. */
export const outputFps = (c: Choice, src: Source): number => c.fps ?? src.fps;

export function videoBitrate(c: Choice, src: Source, codec: ExportFormatOption["videoCodec"], audio: "aac" | "opus" = codec === "h264" ? "aac" : "opus"): number {
  // Bits per pixel per frame (ADR 0004). No 1 Mbps floor like the engine default: on a tiny frame that floor made the estimate several times too big.
  const bpp = codec === "h264" ? 0.1 : codec === "vp9" ? 0.075 : 0.06;
  const rate = c.width * c.height * outputFps(c, src) * bpp * QUALITY_FACTOR[c.quality];
  const normal = Math.min(80_000_000, Math.max(100_000, Math.round(rate)));
  // Size-capped preset: never above what keeps the file under the cap (same floor, so a very long video still gets a picture and the estimate says it will not fit).
  return c.capBytes ? Math.min(normal, Math.max(100_000, Math.round(capVideoBps(c.capBytes, src.seconds, audioBitrate(audio))))) : normal;
}

export const audioBitrate = (audio: "aac" | "opus"): number => (audio === "aac" ? 192_000 : 128_000);

/**
 * A plain-words note for the dialog when the file is WebM only because this device cannot make MP4 (ADR 0004: H.264 is the default wherever
 * it encodes). Null otherwise, including when the person picked WebM on purpose. Pure; the copy key lives in en.json.
 */
/** The format's name in the dialog (a message key). An MP4 that could only get Opus sound on this device (no AAC encoder) does not claim to work everywhere. */
export function formatLabelKey(f: Pick<ExportFormatOption, "id" | "audioCodec">, desktop = false): string {
  if (desktop && f.id === "webm-vp9") return "export.format.webm-vp9.offline";
  if (f.id === "mp4-h264" && f.audioCodec === "opus") return "export.format.mp4-h264.opus";
  return FORMAT_KEY[f.id];
}
const FORMAT_KEY: Record<ExportFormatId, string> = { "mp4-h264": "export.format.mp4-h264", "webm-vp9": "export.format.webm-vp9", "webm-av1": "export.format.webm-av1" };

export function formatNote(f: ExportFormatOption, options: readonly ExportFormatOption[]): "export.format.noMp4" | null {
  if (f.container !== "webm" || options.length === 0) return null;
  return options.some((o) => o.id === "mp4-h264") ? null : "export.format.noMp4";
}

/** The format the choice resolves to on this device, or null when none is encodable. */
export function pickFormat(c: Choice, options: readonly ExportFormatOption[], auto: ExportFormatId | null): ExportFormatOption | null {
  const id = c.format === "auto" ? auto : c.format;
  return options.find((o) => o.id === id) ?? options.find((o) => o.id === auto) ?? options[0] ?? null;
}

/**
 * W5-6 / M5A-6: the dialog says "About" and the encoder runs at a constant bitrate (`videoConfig`), so the figure holds both ways. The encoder overshoots its target a little (rate control) and the
 * container adds its tables: measured in the wave-5 audit, 12 s MP4 1080p 9.59 MB against 9.52 MB (+0.7%), 720p 2.76 MB against 2.68 MB (+3%).
 * 6% plus 16 kB covers both with room (a tiny 5 s 160x120 file stays under 200 kB) (`tests/unit/export-dialog.test.ts`).
 */
export const ESTIMATE_MARGIN = { factor: 1.06, bytes: 16_000 } as const;
export const withMargin = (bytes: number): number => Math.round(bytes * ESTIMATE_MARGIN.factor + ESTIMATE_MARGIN.bytes);

/** At most about how big the file will be: target bitrate x length, plus the margin above. The encoder is variable-rate, so easy footage comes out smaller. */
export function estimateBytes(c: Choice, src: Source, f: ExportFormatOption): number {
  return withMargin(((videoBitrate(c, src, f.videoCodec, f.audioCodec) + audioBitrate(f.audioCodec)) * src.seconds) / 8);
}

/**
 * M5F-1: what the software H.264 encoder really does with a bitrate it is asked for. Measured in the final audit (Michal, Rina): up to +45 % on detailed
 * footage ("About 12.7 MB" made 17.2 MB). The shown estimate for an uncapped choice is therefore a range, from `estimateBytes` up to this share more.
 */
export const OVERSHOOT_MAX = 1.5; // M5P-28: 1.45 was the audit's worst case, and a detailed clip then made 18.5 MB against a shown 12.7–18.4: the top end now has room.
/** After a re-encode the file aims at this share of the cap (the first pass showed the encoder can be off by several percent either way). */
export const REFIT_MARGIN = 0.92;
/** The container's own tables and headers, in bytes (see `ESTIMATE_MARGIN`). */
const CONTAINER_BYTES = ESTIMATE_MARGIN.bytes;

/** True when a finished file is within the platform's size cap (no cap: always). */
export const fitsCap = (bytes: number, capBytes: number | undefined): boolean => capBytes === undefined || bytes <= capBytes;

/**
 * The video bitrate for the second try: the first pass asked for `videoBps`, the finished file had `actualBytes` against `capBytes`. The audio and the container
 * are fixed, so only the picture's share is scaled: the bitrate becomes `videoBps x (what the picture may take / what it took)`, aimed at `REFIT_MARGIN` of
 * the cap, never below the same floor as `videoBitrate`. `shrink` (below 1) asks for even less, for the "Make it smaller" try.
 */
export function refitVideoBps(videoBps: number, actualBytes: number, capBytes: number, audioBps: number, seconds: number, shrink = 1): number {
  const fixed = (audioBps * Math.max(0.1, seconds)) / 8 + CONTAINER_BYTES;
  const tookVideo = actualBytes - fixed;
  if (tookVideo <= 0) return videoBps;
  const mayVideo = Math.max(1, capBytes * REFIT_MARGIN - fixed);
  return Math.max(100_000, Math.round(videoBps * (mayVideo / tookVideo) * shrink));
}

/** The next size down for "Make it smaller": three quarters of each side (about half the pixels), even numbers, or null at the floor (a 240-pixel short side). */
export function smallerSize(width: number, height: number): { width: number; height: number } | null {
  const even = (n: number) => Math.max(2, Math.round((n * 0.75) / 2) * 2);
  if (Math.min(width, height) <= 240) return null;
  return { width: even(width), height: even(height) };
}

/** One try of a capped export: the bitrate asked for and the picture size it was made at (M5P-10: the dialog needs both to size the next try). */
export interface Pass { videoBps: number; width?: number; height?: number }
/** A capped export is made at most this many times in all: the first file, then up to two re-encodes sized from what was measured (M5P-10). */
export const MAX_PASSES = 3;

/**
 * M5P-10: the next try after a file came out over its cap. Sized from the file just measured and the bitrate THAT file was made with (not the first one):
 * the bitrate is scaled by what the picture may take over what it took, aimed under the cap (and under `ceilingBytes`, the file the person already has,
 * so a "smaller" file is never a bigger one). A try that asks for the size to go down (`resize`, or the third try) also steps the picture size down, and
 * lowers the bitrate with it, because very detailed footage does not shrink in proportion to its bitrate at the same size.
 */
export function nextPass(prev: Pass, actualBytes: number, capBytes: number, audioBps: number, seconds: number, opts: { resize?: boolean; ceilingBytes?: number } = {}): Pass {
  const aim = opts.ceilingBytes ? Math.min(capBytes, opts.ceilingBytes * 0.9) : capBytes;
  const smaller = opts.resize && prev.width && prev.height ? smallerSize(prev.width, prev.height) : null;
  const bps = refitVideoBps(prev.videoBps, actualBytes, aim, audioBps, seconds, smaller ? 0.9 : 1);
  return smaller ? { videoBps: bps, ...smaller } : { videoBps: bps, ...(prev.width ? { width: prev.width, height: prev.height } : null) };
}

/** "12.7 to 17.2 MB": a range without repeating the unit when both ends have it. A word joiner after the dash keeps it on one line (a dash allows a break after it; M5P-45). */
export function formatRange(lo: number, hi: number, locale?: string): string {
  const a = formatBytes(lo, locale);
  const b = formatBytes(hi, locale);
  const ua = a.split(/[ \u00a0]/).pop();
  return a === b ? a : ua === b.split(/[ \u00a0]/).pop() ? `${a.slice(0, a.length - (ua?.length ?? 0)).trim()}\u2013\u2060${b}` : `${a}\u2013\u2060${b}`;
}

/**
 * What the dialog shows as the size. A capped choice is held under its cap by the re-encode (`useExport`), so it keeps its single figure; an uncapped one
 * is a range up to `OVERSHOOT_MAX`, because the encoder may overshoot (M5F-1). Easy footage comes out below the low end.
 */
export function estimateLabel(c: Choice, src: Source, f: ExportFormatOption, locale?: string): string {
  const lo = estimateBytes(c, src, f);
  if (c.capBytes !== undefined) return formatApprox(lo, locale);
  const hi = Math.round(lo * OVERSHOOT_MAX);
  return hi - lo < lo * 0.15 ? formatApprox(lo, locale) : formatApproxRange(lo, hi, locale);
}

/** M5P-22: a size said as a person would say it, with no false precision: "9 MB", "840 KB", "1.4 MB" (whole megabytes from 2 MB up). */
export function formatApprox(n: number, locale?: string): string {
  if (n < 100_000) return formatBytes(n, locale);
  if (n < 1_000_000) return formatBytes(Math.round(n / 10_000) * 10_000, locale);
  const mb = n / 1e6;
  const text = new Intl.NumberFormat(locale, { maximumFractionDigits: mb >= 2 ? 0 : 1 }).format(mb >= 2 ? Math.round(mb) : Math.round(mb * 10) / 10);
  return n < 1e9 ? `${text}\u00a0MB` : formatBytes(n, locale);
}

/** M5P-22: the same for a range, rounded outwards so the promise holds ("4.25–6.17 MB" is "4–7 MB"); one unit, on one line. */
export function formatApproxRange(lo: number, hi: number, locale?: string): string {
  if (lo < 2_000_000 || hi >= 1e9) {
    const step = hi >= 1_000_000 ? 100_000 : 10_000; // 0.1 MB, or 10 KB under a megabyte
    return formatRange(lo < 100_000 ? lo : Math.floor(lo / step) * step, Math.ceil(hi / step) * step, locale);
  }
  const a = Math.floor(lo / 1e6) * 1e6;
  const b = Math.ceil(hi / 1e6) * 1e6;
  return a === b ? formatApprox(a, locale) : formatRange(a, b, locale);
}

/** M5F-2: WhatsApp on iPhones plays only AAC sound. A device that can make only Opus must not offer WhatsApp as a fit. */
export const noWhatsappSound = (id: PresetId | "custom", f: Pick<ExportFormatOption, "audioCodec"> | null | undefined): boolean => id === "whatsapp" && !!f && f.audioCodec !== "aac";

/**
 * M5P-19: "Only In to Out". The part of the project between the In and Out marks, as output frames (`ExportSettings.range`), and its length in seconds. Null when
 * no range is set or it is empty. The estimate and the capped re-encode use the shorter length.
 */
export function inOutRange(c: Choice, src: Source): { range: { startFrame: number; endFrame: number }; seconds: number } | null {
  if (!src.range || !(src.range.end > src.range.start)) return null;
  const fps = outputFps(c, src);
  const startFrame = Math.max(0, Math.floor(src.range.start * fps + 1e-6));
  const endFrame = Math.max(startFrame + 1, Math.ceil(src.range.end * fps - 1e-6));
  return { range: { startFrame, endFrame }, seconds: (endFrame - startFrame) / fps };
}

/** The settings handed to `engine.export.start` (the sequence and the media files are added by the caller). */
/** What the dialog starts an export with: the engine's settings, plus "Burn in subtitles" (M3 W2A-3; absent or true: drawn into the picture). */
export type StartSettings = Omit<ExportSettings, "sequence" | "sources"> & { burnSubtitles?: boolean; /** M5F-1: the platform's size cap the finished file must fit (not an engine setting: `useExport` checks the file and re-encodes). */ capBytes?: number; /** M5P-10: the size of the file this one replaces ("Make it smaller"): the result aims under it, never above. */ ceilingBytes?: number };

export function buildSettings(c: Choice, src: Source, f: ExportFormatOption): Omit<ExportSettings, "sequence" | "sources"> {
  return {
    container: f.container,
    videoCodec: f.videoCodec,
    audioCodec: f.audioCodec,
    width: c.width,
    height: c.height,
    ...(c.fps !== null ? { frameRate: frameRateOf(c.fps) } : null),
    videoBitrate: videoBitrate(c, src, f.videoCodec, f.audioCodec),
    audioBitrate: audioBitrate(f.audioCodec),
  };
}

export function formatBytes(n: number, locale?: string): string {
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  const text = new Intl.NumberFormat(locale, { maximumFractionDigits: v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 2 }).format(v);
  return `${text}\u00a0${units[i]}`; // M5P-45: a no-break space, so "10 MB" never breaks between the number and its unit
}

/** `m:ss` (or `h:mm:ss`) for a length in seconds. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Whole seconds left, rounded up to 5 s above a minute so the figure does not jitter. */
export function etaSeconds(etaMs: number): number {
  const s = Math.max(1, Math.ceil(etaMs / 1000));
  return s > 60 ? Math.ceil(s / 5) * 5 : s;
}

/**
 * The time left (UX r16, fixed in M2.1 R-03 and W1-4): the rate over the last 10 s, folded into a moving average (alpha 0.5, one fold per half
 * second), gives an estimate. The first `ETA_WARMUP_MS` after the first progress are not used as a starting point: decoder, compositor and encoder
 * start slowly, and measuring from there made the first figure 2 to 3 times too high (W1-4: "about 3 minutes" for a 60 s job). The first estimate
 * needs `ETA_FIRST_MS` of steady data. Then the shown finish time follows the estimate when the two differ by more than 10%: at once when the
 * estimate is earlier (good news is never held back), halfway each step when it is later (a job that slows down late moves the finish later instead
 * of promising it early, DESK-7). A steady job counts down without jitter. Returns whole seconds (see `etaSeconds`) or null while there is no rate.
 */
export interface EtaState { samples: { at: number; f: number }[]; rate: number; deadline: number | null; start?: number }
export const ETA_WARMUP_MS = 1000;
export const ETA_FIRST_MS = 2000;
export const newEta = (): EtaState => ({ samples: [], rate: 0, deadline: null });
export function stepEta(s: EtaState, now: number, fraction: number): number | null {
  const last = s.samples[s.samples.length - 1];
  s.start ??= now;
  if (!last || now - last.at >= 500) {
    s.samples.push({ at: now, f: fraction });
    while (s.samples.length > 2 && now - s.samples[0]!.at > 10_000) s.samples.shift();
    const base = s.samples.find((x) => x.at - s.start! >= ETA_WARMUP_MS);
    if (base && now - base.at >= ETA_FIRST_MS && fraction > base.f) {
      const inst = (fraction - base.f) / (now - base.at);
      s.rate = s.rate > 0 ? 0.5 * inst + 0.5 * s.rate : inst;
      const estimate = (1 - fraction) / s.rate;
      const shown = s.deadline === null ? null : s.deadline - now;
      if (shown === null || estimate < 0.9 * shown) s.deadline = now + estimate;
      else if (estimate > 1.1 * shown) s.deadline = now + shown + 0.5 * (estimate - shown);
    }
  }
  return s.deadline === null ? null : etaSeconds(s.deadline - now);
}

// ---- the remembered choice ----
export interface Remembered { preset: PresetId | "custom"; custom?: Choice }
const KEY = "overcut.export";

export function loadRemembered(store: Pick<Storage, "getItem"> | undefined = safeStorage()): Remembered {
  try {
    const raw = store?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Remembered>) : null;
    if (v && (v.preset === "custom" || PRESET_IDS.includes(v.preset as PresetId))) return { preset: v.preset as Remembered["preset"], ...(v.preset === "custom" && isChoice(v.custom) ? { custom: v.custom } : null) };
  } catch { /* unreadable: use the default */ }
  return { preset: "original" };
}

/** Whether a choice was ever saved on this device: a first export of a tall project starts on the TikTok / Shorts tile (audit 3, O25). */
export function hasRemembered(store: Pick<Storage, "getItem"> | undefined = safeStorage()): boolean {
  try { return !!store?.getItem(KEY); } catch { return false; }
}

export function saveRemembered(r: Remembered, store: Pick<Storage, "setItem"> | undefined = safeStorage()): void {
  try { store?.setItem(KEY, JSON.stringify(r)); } catch { /* private mode: the choice lasts this session */ }
}

function safeStorage(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

function isChoice(c: unknown): c is Choice {
  const v = c as Partial<Choice> | undefined;
  return !!v && typeof v.width === "number" && typeof v.height === "number" && (v.fps === null || typeof v.fps === "number") && typeof v.format === "string" && QUALITIES.includes(v.quality as QualityId) && (v.capBytes === undefined || typeof v.capBytes === "number");
}

/** A remembered custom choice still valid for this project (sizes at or below the project's, same frame-rate rule), else null. */
export function usableCustom(c: Choice | undefined, src: Source): Choice | null {
  if (!c || c.width > even(src.width) || c.height > even(src.height) || (c.fps !== null && !fpsSteps(src.fps).includes(c.fps))) return null;
  return c;
}

// ---- loudness (T1-09, docs/features/loudness.md) ----
/** "Normalize loudness" in the dialog: a platform family's integrated target, or off (the mix as made). Remembered per device, never in the project. */
export type LoudnessChoice = LoudnessTargetId | "off";
export const LOUDNESS_CHOICES: readonly LoudnessChoice[] = ["web", "podcast", "broadcast", "ustv", "off"];
/** The default: -14 LUFS, what the big video and music platforms play at. */
export const DEFAULT_LOUDNESS: LoudnessChoice = "web";
const LOUDNESS_KEY = "overcut.export.loudness";

export function loadLoudness(store: Pick<Storage, "getItem"> | undefined = safeStorage()): LoudnessChoice {
  try {
    const v = store?.getItem(LOUDNESS_KEY);
    if (v && (LOUDNESS_CHOICES as readonly string[]).includes(v)) return v as LoudnessChoice;
  } catch { /* unreadable: the default */ }
  return DEFAULT_LOUDNESS;
}

export function saveLoudness(c: LoudnessChoice, store: Pick<Storage, "setItem"> | undefined = safeStorage()): void {
  try { store?.setItem(LOUDNESS_KEY, c); } catch { /* private mode: lasts this session */ }
}

/** The settings part for a loudness choice (`ExportSettings.loudness`); the master limiter stays on either way. */
export function loudnessSettings(c: LoudnessChoice): Pick<ExportSettings, "loudness"> {
  return c === "off" ? {} : { loudness: { target: LOUDNESS_TARGETS[c] } };
}

// ---- errors ----
/** The message key for a failure; the dialog shows it with t(). Anything not an `ExportError` is a generic failure. */
export function errorKey(e: unknown): string {
  const code: ExportErrorCode | "unknown" = e instanceof ExportError ? e.code : "unknown";
  switch (code) {
    case "storage_failed": return "export.err.storage";
    case "encode_failed": return "export.err.encode";
    case "unsupported": return "export.err.unsupported";
    case "media_unavailable": return "export.err.media";
    case "media_failed": return "export.err.mediaFailed";
    case "empty_sequence": return "export.err.empty";
    case "not_yet": return "export.err.notYet";
    default: return "export.err.unknown";
  }
}
export const isCancel = (e: unknown): boolean => e instanceof ExportError && e.code === "cancelled";

/** A name worth saving under: "OverCut export 2026-11-23.mp4" (the engine's own file name is an internal id). */
export function saveName(internal: string, projectName?: string | null, date: Date = new Date()): string {
  const ext = internal.includes(".") ? internal.slice(internal.lastIndexOf(".")) : "";
  // r15: the file is named after the project ("Summer trip.mp4"); a project with no name keeps the dated default.
  const base = Array.from(projectName ?? "", (ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? "" : ch)).join("").trim().replace(/\s+/g, " ").slice(0, 80).trim();
  return `${base || `OverCut export ${date.toISOString().slice(0, 10)}`}${ext}`;
}

/** The chip's second line, as a message key plus values, so it never promises more than the output delivers. */
export function presetHint(id: PresetId, src: Source, locale?: string, format: ExportFormatOption = PHONE_FORMAT): { key: string; values: Record<string, string> } {
  const c = presetChoice(id, src);
  const size = `${c.width}×${c.height}`;
  // M5A-21: the first thing a tile says is how big the file will be ("about 9 MB"), not its pixels; `size` stays in the values for the details and tests.
  const about = estimateLabel(c, src, format, locale);
  const short = Math.min(src.width, src.height);
  const up = presetEnlarges(src, PLATFORMS[id]?.short ?? 0);
  const from: Record<string, string> = up ? { from: `${src.width}×${src.height}` } : {};
  switch (id) {
    case "original": return { key: "export.preset.original.hint", values: { size, about } };
    case "youtube": return { key: up ? "export.preset.youtube.up" : short < 1080 ? "export.preset.youtube.capped" : "export.preset.youtube.hint", values: { size, about, ...from } };
    case "small": return { key: short < 720 ? "export.preset.small.capped" : "export.preset.small.hint", values: { size, about } };
    case "vertical": return { key: needsBars(id, src) ? "export.preset.vertical.bars" : up ? "export.preset.vertical.up" : "export.preset.vertical.hint", values: { size, about, ...from } };
    case "facebook": return { key: up ? "export.preset.facebook.up" : short < 1080 ? "export.preset.facebook.capped" : "export.preset.facebook.hint", values: { size, about, ...from } };
    case "x": return { key: up && Math.min(c.width, c.height) === UPSCALE_TO ? "export.preset.x.up" : short < 1080 ? "export.preset.x.capped" : "export.preset.x.hint", values: { size, about, cap: formatBytes(PLATFORMS[id]!.capBytes!, locale), ...from } };
    case "whatsapp": if (format.audioCodec !== "aac") return { key: "export.preset.whatsapp.noAac", values: { size, about, cap: formatBytes(PLATFORMS[id]!.capBytes!, locale) } };
    // falls through: a device with AAC gets the same line as Discord
    case "discord": return { key: "export.preset.capped.hint", values: { size, about, cap: formatBytes(PLATFORMS[id]!.capBytes!, locale) } };
  }
}

/** The format a tile's size is figured for when the dialog gives none: MP4 with H.264 and AAC, what the family's phones make and play. The dialog passes the format it will really write, so a tile and the figure at the top agree. */
const PHONE_FORMAT: ExportFormatOption = { id: "mp4-h264", container: "mp4", videoCodec: "h264", audioCodec: "aac", warnings: [] };

// ---- desktop app: what the native encoder offers (docs/features/desktop.md) ----
/**
 * The formats the desktop app can write on this computer. MP4 (H.264 + AAC) needs an H.264 encoder: an OS / GPU one, or Cisco's OpenH264 once the person
 * has enabled it. Without one, WebM (VP9 + Opus, no network) is the default where the app can write it. Never offers a format the encoder cannot make.
 */
export function desktopFormats(c: DesktopCodecs): ExportFormats {
  if (c.h264 !== "none") return { options: [{ id: "mp4-h264", container: "mp4", videoCodec: "h264", audioCodec: "aac", warnings: [] }], auto: "mp4-h264" };
  if (c.webm) return { options: [{ id: "webm-vp9", container: "webm", videoCodec: "vp9", audioCodec: "opus", warnings: [] }], auto: "webm-vp9" };
  return { options: [], auto: null };
}

/** True when MP4 is missing and the person can switch it on (the explicit "Enable MP4" button): never downloads by itself. */
export const canOfferH264Download = (c: DesktopCodecs): boolean => c.h264 === "none" && c.canEnableH264;

/** The full failure for the "Technical details" box: code, name, message, stage, clip and position, encoder configs, stack and every earlier attempt. One line per fact so a screenshot of it is enough. */
export function describeFailure(e: unknown): string {
  const lines: string[] = [];
  const add = (label: string, v: unknown): void => { if (v !== undefined && v !== "") lines.push(`${label}: ${String(v)}`); };
  const detail = (d: ExportFailureDetail, indent: string): void => {
    const put = (label: string, v: unknown): void => { if (v !== undefined && v !== "") lines.push(`${indent}${label}: ${String(v)}`); };
    put("error", [d.name, d.message].filter(Boolean).join(": "));
    put("stage", d.stage);
    put("clip", d.clip);
    put("at", d.at);
    put("frames encoded", d.frames);
    put("compatibility level", d.level);
    put("video", d.video);
    put("audio", d.audio);
    if (d.filename) put("source", `${d.filename}:${d.lineno ?? 0}:${d.colno ?? 0}`);
    put("stack", d.stack?.split("\n").slice(0, 6).join(" | "));
  };
  if (e instanceof ExportError) {
    add("code", e.code);
    add("message", e.message);
    if (e.detail) detail(e.detail, "");
    e.detail?.attempts?.forEach((a, i) => { lines.push(`attempt ${i + 1} (failed earlier):`); detail(a, "  "); });
  } else if (e instanceof Error) {
    add("error", `${e.name}: ${e.message}`);
    add("stack", e.stack?.split("\n").slice(0, 6).join(" | "));
  } else add("error", String(e));
  return lines.join("\n");
}

/** Seconds of black for the gap warning: "18", "2.5", "0.4" (one decimal under 10 s, none above; never "0"). */
export function formatGapSeconds(seconds: number): string {
  if (seconds >= 10) return String(Math.round(seconds));
  const r = Math.round(seconds * 10) / 10;
  return String(r === 0 ? 0.1 : r);
}

// ---- Picture exports (M2-032): sizes, frame rates, the range from the playhead, the estimate and its warnings. ----

export interface ImageChoice {
  format: ImageFormatId;
  /** Output width in pixels (height follows the project's shape). */
  width: number;
  /** Output frame rate (animations and sequences). */
  fps: number;
  /** Seconds from the playhead, the in/out range (`Source.range`), or the whole edit. */
  span: number | "all" | "range";
}

const IMAGE_KEY = "overcut.export.image";
const SPANS = [2, 5, 10, 30];

/** Widths offered: common sizes below the project's own, then the project's. */
export function imageWidthSteps(src: Pick<Source, "width">): number[] {
  return [...[320, 480, 720, 1080, 1280, 1920].filter((w) => w < src.width), even(src.width)];
}

/** Frame rates offered, at most the project's; GIF stops at 30 (50 is its real ceiling, and 30 already makes big files). */
export function imageFpsSteps(src: Pick<Source, "fps">, format: ImageFormatId): number[] {
  const max = format === "gif" ? Math.min(30, src.fps) : src.fps;
  const steps = [10, 12, 15, 20, 24, 25, 30, 50, 60].filter((f) => f <= max + 0.01);
  return steps.length ? steps : [Math.max(1, Math.floor(max))];
}

export function imageSpans(src: Pick<Source, "seconds" | "range">): ImageChoice["span"][] {
  return [...(src.range ? (["range"] as const) : []), ...SPANS.filter((s) => s < src.seconds), "all"];
}

/**
 * Defaults per format: a small, smooth-enough GIF; WebP / APNG a bit larger; stills and sequences at full size. Keeps the range of `prev`;
 * otherwise the in/out range when one is set, else 5 s from the playhead (the whole edit when it is not longer than that) (W3-5).
 */
export function imageDefaults(format: ImageFormatId, src: Source, prev?: ImageChoice): ImageChoice {
  const widths = imageWidthSteps(src);
  const near = (w: number) => widths.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
  const width = format === "gif" ? near(480) : format === "webp" || format === "apng" ? near(720) : widths[widths.length - 1]!;
  const fpsList = imageFpsSteps(src, format);
  const want = format === "gif" ? 15 : format.startsWith("seq") ? src.fps : 30;
  const fps = fpsList.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  const keep = prev && imageSpans(src).includes(prev.span) ? prev.span : undefined;
  const span = keep ?? (src.range ? "range" : src.seconds <= 5 ? "all" : 5);
  return { format, width, fps, span };
}

/** The output frames `[start, end)` at `fps` and what they cost. `playhead` is in project frames. */
export function imageEstimate(c: ImageChoice, opt: ImageFormatOption, src: Source, playhead: number, sample?: ImageSample | null) {
  const heightOf = (w: number) => even((w * src.height) / src.width);
  const height = heightOf(c.width);
  const atSeconds = Math.max(0, playhead / src.fps);
  if (opt.group === "still") {
    const startSeconds = Math.min(atSeconds, Math.max(0, src.seconds - 1 / src.fps));
    const bytes = estimateImageBytes(opt.id, c.width, height, 1, sample);
    return { startSeconds, seconds: 0, frames: 1, bytes, height, heightOf, warnings: [] as ("big" | "long")[] };
  }
  const total = Math.max(1, Math.ceil(src.seconds * c.fps - 1e-6));
  let start = 0;
  let end = total;
  if (c.span === "range" && src.range) {
    start = Math.min(total - 1, Math.max(0, Math.floor(src.range.start * c.fps + 1e-6)));
    end = Math.max(start + 1, Math.min(total, Math.ceil(src.range.end * c.fps - 1e-6)));
  } else if (typeof c.span === "number") {
    const n = Math.max(1, Math.round(c.span * c.fps));
    start = Math.floor(atSeconds * c.fps + 1e-6);
    if (start + n > total) start = Math.max(0, total - n); // near the end: the last `span` seconds instead of a stub
    end = Math.min(total, start + n);
  }
  const frames = end - start;
  const bytes = estimateImageBytes(opt.id, c.width, height, frames, sample);
  return { startSeconds: start / c.fps, seconds: frames / c.fps, frames, start, end, bytes, height, heightOf, warnings: imageWarnings(opt.id, bytes, frames / c.fps) };
}

/**
 * M5 lane AK sweep: an animated GIF / WebP / APNG of a detailed clip came out 30% over the single figure shown ("About 3.4 MB", made 4.4 MB), so, like a video
 * choice (`OVERSHOOT_MAX`), it is shown as a range up to this share more; easy footage comes out below the low end. A still keeps its single figure.
 */
export const IMAGE_ANIM_OVERSHOOT = 1.6;
/** The size line of the picture export: one figure for a still, a range for an animation (nothing is shown as a range when it would be under 15% wide). */
export function imageSizeLabel(bytes: number, animated: boolean, locale?: string): string {
  if (!animated) return formatBytes(bytes, locale);
  const hi = Math.round(bytes * IMAGE_ANIM_OVERSHOOT);
  return hi - bytes < bytes * 0.15 ? formatBytes(bytes, locale) : formatApproxRange(bytes, hi, locale);
}

export function buildImageSettings(c: ImageChoice, opt: ImageFormatOption, src: Source, playhead: number): Omit<ExportSettings, "sequence" | "sources"> {
  const e = imageEstimate(c, opt, src, playhead);
  if (opt.group === "still") {
    // A still is the project frame under the playhead, at the project's own rate.
    const f = Math.min(Math.max(0, Math.round(playhead)), Math.max(0, Math.ceil(src.seconds * src.fps - 1e-6) - 1));
    return { image: opt.image, width: c.width, height: e.height, range: { startFrame: f, endFrame: f + 1 } };
  }
  return { image: opt.image, width: c.width, height: e.height, frameRate: frameRateOf(c.fps), range: { startFrame: e.start ?? 0, endFrame: e.end ?? e.frames } };
}

export function loadImageChoice(src: Source): ImageChoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(IMAGE_KEY) ?? "null") as Partial<ImageChoice> | null;
    if (!v || typeof v.format !== "string" || typeof v.width !== "number" || typeof v.fps !== "number") return null;
    const base = imageDefaults(v.format as ImageFormatId, src);
    return {
      format: v.format as ImageFormatId,
      width: imageWidthSteps(src).includes(v.width) ? v.width : base.width,
      fps: imageFpsSteps(src, v.format as ImageFormatId).includes(v.fps) ? v.fps : base.fps,
      span: base.span, // the length follows this project (its range, else 5 s), not the last export

    };
  } catch {
    return null;
  }
}

export function saveImageChoice(c: ImageChoice): void {
  try { localStorage.setItem(IMAGE_KEY, JSON.stringify(c)); } catch { /* private mode: not remembered */ }
}

/**
 * The queue row's name for a job (W3-2): the project and what it makes, e.g. "Holiday · MP4 1080p", "Holiday · GIF 270p", "Holiday · PNG still
 * 1080p", so two similar jobs can be told apart. Stored with the job, so it survives a reload.
 */
export function jobLabel(settings: Pick<ExportSettings, "container" | "width" | "height" | "image" | "audioOnly">, name: string): string {
  if (settings.audioOnly) return `${name} · ${AUDIO_CHIP[settings.audioOnly.format]}`;
  const p = settings.width && settings.height ? ` ${Math.min(settings.width, settings.height)}p` : "";
  const im = settings.image;
  const what = im
    ? im.kind === "still" || im.kind === "sequence"
      ? `${(im.format ?? "png").toUpperCase()} ${im.kind === "still" ? "still" : "sequence"}`
      : im.kind === "apng" ? "APNG" : im.kind === "webp" ? "WebP" : "GIF"
    : settings.container === "webm" ? "WebM" : "MP4";
  return `${name} · ${what.replace("WEBP", "WebP")}${p}`;
}

// ---- UX r17 (M2.1-UX-17): no false alarms ----
/** A black stretch at the very end shorter than this is not worth a warning (sound 0.1 s longer than the picture: nothing anyone sees). */
export const TRAILING_GAP_MIN_S = 0.25;
/** The gaps worth a warning: every gap inside the video, and a gap at the end only from `TRAILING_GAP_MIN_S` on. `endSec`: where the video ends. */
export function warnGaps<G extends { start: number; end: number }>(gaps: readonly G[], endSec: number): G[] {
  return gaps.filter((g) => g.end < endSec - 1e-6 || g.end - g.start >= TRAILING_GAP_MIN_S);
}
/** The time left is shown from this share of the job on: before it the first figures were several times too high (audit A-15: "4 minutes" for a 74 s job). */
export const ETA_MIN_FRACTION = 0.05;

// ---- Audio only (M3 T2-07, AU-12) ----
/** Short names on the format chips and in the queue. */
export const AUDIO_CHIP: Record<AudioExportFormat, string> = { aac: "M4A", opus: "Opus", wav: "WAV", flac: "FLAC" };
/** Bitrate per quality for the compressed formats (stereo). Lossless formats have no quality choice. */
export const AUDIO_BITRATE: Record<"aac" | "opus", Record<QualityId, number>> = {
  aac: { high: 256_000, medium: 192_000, low: 128_000 },
  opus: { high: 160_000, medium: 128_000, low: 96_000 },
};
/** FLAC of typical speech and music is about 55% of the WAV (16-bit); a guide, the estimate says "about". */
export const FLAC_RATIO = 0.55;

export interface AudioChoice {
  format: AudioExportFormat;
  quality: QualityId;
  /** The whole project, or the in/out range when one is set. */
  span: "all" | "range";
}
const AUDIO_KEY = "overcut.export.audio";

/** The remembered choice when this device still offers its format, else the first offered (the most compatible). */
export function audioDefaults(offered: readonly AudioExportFormat[], src: Pick<Source, "range">, prev?: AudioChoice | null): AudioChoice | null {
  const format = prev && offered.includes(prev.format) ? prev.format : offered[0];
  if (!format) return null;
  return { format, quality: prev?.quality ?? "medium", span: src.range && prev?.span !== "all" ? "range" : "all" };
}

/** Seconds the export covers. */
export function audioSeconds(c: AudioChoice, src: Pick<Source, "seconds" | "range">): number {
  return c.span === "range" && src.range ? Math.max(0, src.range.end - src.range.start) : src.seconds;
}

/** Expected file size: bitrate x length for AAC / Opus (plus a little container), 4 bytes a sample frame for WAV, `FLAC_RATIO` of that for FLAC. */
export function audioEstimateBytes(c: AudioChoice, src: Pick<Source, "seconds" | "range">, sampleRate = 48_000): number {
  const s = audioSeconds(c, src);
  if (c.format === "wav") return 44 + Math.round(s * sampleRate * 4);
  if (c.format === "flac") return Math.round(s * sampleRate * 4 * FLAC_RATIO);
  return Math.round((s * AUDIO_BITRATE[c.format][c.quality]) / 8 * 1.01);
}

export function buildAudioSettings(c: AudioChoice, src: Pick<Source, "fps" | "seconds" | "range">): Omit<ExportSettings, "sequence" | "sources"> {
  const range = c.span === "range" && src.range
    ? { range: { startFrame: Math.max(0, Math.round(src.range.start * src.fps)), endFrame: Math.max(Math.round(src.range.start * src.fps) + 1, Math.round(src.range.end * src.fps)) } }
    : null;
  return { audioOnly: { format: c.format }, ...(c.format === "aac" || c.format === "opus" ? { audioBitrate: AUDIO_BITRATE[c.format][c.quality] } : null), ...range };
}

export function loadAudioChoice(): AudioChoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(AUDIO_KEY) ?? "null") as Partial<AudioChoice> | null;
    if (!v || !(v.format && v.format in AUDIO_CHIP)) return null;
    return { format: v.format, quality: v.quality && QUALITIES.includes(v.quality) ? v.quality : "medium", span: v.span === "all" ? "all" : "range" };
  } catch {
    return null;
  }
}

export function saveAudioChoice(c: AudioChoice): void {
  try { localStorage.setItem(AUDIO_KEY, JSON.stringify(c)); } catch { /* private mode: not remembered */ }
}
