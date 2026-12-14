/**
 * What OverCut opens, where (the format support matrix, docs/features/media-io.md and ADR 0004), and the one clear sentence a refused file gets.
 * Pure: no DOM, no engine. `probe.ts` calls `explainFailure` when the engine refuses a file; the bin shows `refusalText`.
 */
import { MediaDecodeError } from "@app/engine-client";

/**
 * The formats the Media panel advertises as importable (the chips on the empty drop zone). One list, so it is the only line to touch when a
 * new demuxer or decoder lands (docs/features/media-bin.md "Formats"). Keep it to what really imports: a chip is a promise.
 * Today: video MP4/MOV/WebM/MKV, M4A, MP3 and WAV audio, JPG/PNG/WebP/GIF stills.
 */
export const IMPORT_FORMATS: readonly string[] = ["MP4", "MOV", "WebM", "MKV", "M4A", "MP3", "WAV", "JPG", "PNG", "WebP", "GIF"];

/** Where OverCut runs. `chromium`: Chrome, Edge and other Chromium browsers (and Android WebView); `desktop`: the Tauri app (libav decoders). */
export type Platform = "chromium" | "safari" | "firefox" | "desktop";
export const PLATFORMS: readonly Platform[] = ["chromium", "safari", "firefox", "desktop"];
/** `yes`: works; `device`: depends on the device or OS, decided at runtime by the capability probe (`isConfigSupported`); `still`: imports as a still picture; `no`: refused with a message. */
export type Cell = "yes" | "device" | "still" | "no";
export type RowKind = "video" | "audio" | "picture" | "container";
/** What a refused file is best converted to. */
export type Target = "video" | "audio" | "picture" | "png";

export interface FormatRow {
  id: string;
  kind: RowKind;
  /** Plain name for people ("H.265 (HEVC)", "ProRes 422 HQ", "AVI"). Proper names: not translated. */
  name: string;
  target: Target;
  support: Record<Platform, Cell>;
}

const row = (id: string, kind: RowKind, name: string, target: Target, [chromium, safari, firefox, desktop]: [Cell, Cell, Cell, Cell]): FormatRow => ({ id, kind, name, target, support: { chromium, safari, firefox, desktop } });
const ALL: [Cell, Cell, Cell, Cell] = ["yes", "yes", "yes", "yes"];
const NONE: [Cell, Cell, Cell, Cell] = ["no", "no", "no", "no"];
const NATIVE_ONLY: [Cell, Cell, Cell, Cell] = ["no", "no", "no", "yes"];

/** The matrix. Order is the table's order in docs/features/media-io.md; every row has a unit test (tests/unit/formats-matrix.test.ts). */
export const FORMAT_MATRIX: readonly FormatRow[] = [
  // Containers OverCut demuxes itself (crates/media/src/demux): the codec inside decides.
  row("mp4", "container", "MP4", "video", ALL),
  row("mov", "container", "MOV", "video", ALL),
  row("webm", "container", "WebM", "video", ALL),
  row("mkv", "container", "MKV", "video", ALL),
  row("m4a", "container", "M4A", "audio", ALL),
  row("mp3", "container", "MP3", "audio", ALL),
  row("wav", "container", "WAV", "audio", ALL),
  // Containers with no demuxer: named in the message, on every platform.
  row("avi", "container", "AVI", "video", NONE),
  row("mpegts", "container", "MPEG-TS (.ts, .mts, .m2ts)", "video", NONE),
  row("mpegps", "container", "MPEG-PS (.mpg, .vob)", "video", NONE),
  row("asf", "container", "WMV", "video", NONE),
  row("flv", "container", "FLV", "video", NONE),
  row("ogg", "container", "Ogg Vorbis", "audio", NONE), // Ogg Opus (a voice note) opens: the engine reads it (M5 lane AL); a refused Ogg is Vorbis or FLAC
  row("flac", "container", "FLAC", "audio", NONE),
  row("aiff", "container", "AIFF", "audio", NONE),
  // Video codecs (WebCodecs on the web, libav on desktop). `device` = the capability probe decides on this device.
  row("h264", "video", "H.264", "video", ALL),
  row("hevc", "video", "H.265 (HEVC)", "video", ["device", "yes", "device", "yes"]),
  row("vp9", "video", "VP9", "video", ["yes", "device", "yes", "yes"]),
  row("vp8", "video", "VP8", "video", ["yes", "device", "yes", "yes"]),
  row("av1", "video", "AV1", "video", ["yes", "device", "yes", "device"]),
  row("prores", "video", "ProRes", "video", NATIVE_ONLY),
  row("dnxhd", "video", "DNxHD", "video", NATIVE_ONLY),
  row("mpeg4", "video", "MPEG-4 Part 2", "video", NATIVE_ONLY),
  row("mjpeg", "video", "Motion JPEG", "video", NATIVE_ONLY),
  row("dv", "video", "DV", "video", NATIVE_ONLY),
  // Audio codecs.
  row("aac", "audio", "AAC", "audio", ["yes", "yes", "device", "yes"]),
  row("opus", "audio", "Opus", "audio", ["yes", "device", "yes", "yes"]),
  row("mp3codec", "audio", "MP3", "audio", ALL),
  row("pcm", "audio", "PCM (WAV)", "audio", ALL),
  row("vorbis", "audio", "Vorbis", "audio", ["yes", "no", "yes", "yes"]),
  row("flaccodec", "audio", "FLAC", "audio", ["yes", "device", "yes", "yes"]),
  row("ac3", "audio", "Dolby Digital (AC-3)", "audio", NATIVE_ONLY),
  row("eac3", "audio", "Dolby Digital Plus (E-AC-3)", "audio", NATIVE_ONLY),
  row("alac", "audio", "Apple Lossless (ALAC)", "audio", NATIVE_ONLY),
  // Pictures: the browser (or the desktop webview) decodes them (`createImageBitmap`).
  row("jpeg", "picture", "JPG", "picture", ALL),
  row("png", "picture", "PNG", "picture", ALL),
  row("webp", "picture", "WebP", "picture", ALL),
  row("bmp", "picture", "BMP", "picture", ALL),
  row("gif", "picture", "GIF", "picture", ["still", "still", "still", "still"]),
  row("avif", "picture", "AVIF", "picture", ["yes", "device", "yes", "device"]),
  row("heic", "picture", "HEIC", "picture", ["no", "yes", "no", "device"]),
  row("tiff", "picture", "TIFF", "picture", ["no", "yes", "no", "device"]),
  row("svg", "picture", "SVG", "png", NONE),
];

const byId = new Map(FORMAT_MATRIX.map((r) => [r.id, r]));
export const formatRow = (id: string): FormatRow => byId.get(id)!;

const PRORES: Record<string, string> = { apco: "ProRes 422 Proxy", apcs: "ProRes 422 LT", apcn: "ProRes 422", apch: "ProRes 422 HQ", ap4h: "ProRes 4444", ap4x: "ProRes 4444 XQ" };

/** The matrix row of a codec string (WebCodecs string, or the lowercase fourcc / Matroska id the demuxer passes on for codecs it does not know). */
export function codecRow(codec: string): FormatRow | undefined {
  const c = codec.trim().toLowerCase();
  const is = (...p: string[]) => p.some((x) => c === x || c.startsWith(`${x}.`));
  if (is("avc1", "avc3", "v_mpeg4/iso/avc")) return byId.get("h264");
  if (is("hvc1", "hev1", "dvh1", "dvhe", "v_mpegh/iso/hevc")) return byId.get("hevc");
  if (is("vp09", "vp9", "v_vp9")) return byId.get("vp9");
  if (is("vp8", "v_vp8")) return byId.get("vp8");
  if (is("av01", "v_av1")) return byId.get("av1");
  if (c in PRORES || c === "v_prores") return byId.get("prores");
  if (is("avdn", "avdh", "v_dnxhd")) return byId.get("dnxhd");
  if (is("mp4v", "xvid", "divx", "fmp4", "v_mpeg4/iso/asp", "v_mpeg4/iso/sp")) return byId.get("mpeg4");
  if (is("mjpa", "mjpb", "jpeg", "v_mjpeg")) return byId.get("mjpeg");
  if (is("dvc", "dvcp", "dvpp", "dv5n", "dv5p", "dvh5", "dvh6")) return byId.get("dv");
  if (is("mp4a", "a_aac")) return byId.get("aac");
  if (is("opus", "a_opus")) return byId.get("opus");
  if (is("mp3", "a_mpeg/l3")) return byId.get("mp3codec");
  if (c.startsWith("pcm-") || is("lpcm", "sowt", "twos", "in24", "in32", "fl32")) return byId.get("pcm");
  if (is("vorbis", "a_vorbis")) return byId.get("vorbis");
  if (is("flac", "fla", "a_flac")) return byId.get("flaccodec");
  if (is("ac-3", "ac3", "a_ac3")) return byId.get("ac3");
  if (is("ec-3", "eac3", "a_eac3")) return byId.get("eac3");
  if (is("alac", "a_alac")) return byId.get("alac");
  return undefined;
}

/** A codec as people know it: "ProRes 422 HQ" for `apch`, "H.265 (HEVC)" for `hvc1...`; an unknown one keeps its own code. */
export function codecDisplayName(codec: string): string {
  const c = codec.trim().toLowerCase();
  return PRORES[c] ?? codecRow(c)?.name ?? codec.trim();
}

const ascii = (h: Uint8Array, at: number, s: string): boolean => h.length >= at + s.length && s.split("").every((ch, i) => h[at + i] === ch.charCodeAt(0));
const textHead = (h: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < Math.min(h.length, 1024); i++) s += String.fromCharCode(h[i]!);
  return s.replace(/^(\uFEFF|\xEF\xBB\xBF)/, "").trimStart(); // a byte-order mark before the text
};

/** The matrix row of a file's container or picture format, by its first bytes (names and MIME types lie); the extension only for SVG text. */
export function sniffFormat(head: Uint8Array, name = ""): FormatRow | undefined {
  const id = ((): string | undefined => {
    if (head[0] === 0x89 && ascii(head, 1, "PNG")) return "png";
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
    if (ascii(head, 0, "GIF8")) return "gif";
    if (ascii(head, 0, "RIFF")) return ascii(head, 8, "WEBP") ? "webp" : ascii(head, 8, "AVI ") ? "avi" : ascii(head, 8, "WAVE") ? "wav" : undefined;
    if (ascii(head, 0, "BM")) return "bmp";
    if (ascii(head, 0, "II*\0") || ascii(head, 0, "MM\0*")) return "tiff";
    if (ascii(head, 0, "OggS")) return "ogg";
    if (ascii(head, 0, "fLaC")) return "flac";
    if (ascii(head, 0, "FLV")) return "flv";
    if (ascii(head, 0, "FORM") && (ascii(head, 8, "AIFF") || ascii(head, 8, "AIFC"))) return "aiff";
    if ([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11].every((b, i) => head[i] === b)) return "asf";
    if (head[0] === 0 && head[1] === 0 && head[2] === 1 && head[3] === 0xba) return "mpegps";
    if ((head[0] === 0x47 && head[188] === 0x47) || (head[4] === 0x47 && head[196] === 0x47)) return "mpegts";
    if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return textHead(head.subarray(0, 64)).includes("webm") ? "webm" : "mkv";
    if (ascii(head, 0, "ID3") || (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0)) return "mp3";
    if (ascii(head, 4, "ftyp")) {
      const brand = String.fromCharCode(...head.subarray(8, 12));
      if (["avif", "avis"].includes(brand)) return "avif";
      if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) return "heic";
      if (brand === "qt  ") return "mov";
      if (["M4A ", "M4B "].includes(brand)) return "m4a";
      return "mp4";
    }
    if (["moov", "mdat", "wide", "free", "skip", "pnot"].some((b) => ascii(head, 4, b))) return "mov";
    const text = textHead(head);
    if (/^<svg[\s>]/i.test(text) || (/^<\?xml/i.test(text) && /<svg[\s>]/i.test(text)) || /\.svgz?$/i.test(name)) return "svg";
    return undefined;
  })();
  return id ? byId.get(id) : undefined;
}

/** `chromium` / `safari` / `firefox` from a user agent; the desktop app is `desktop` whatever its webview says. */
export function platformOf(userAgent: string, desktop = false): Platform {
  if (desktop) return "desktop";
  if (/firefox\//i.test(userAgent)) return "firefox";
  if (/safari\//i.test(userAgent) && !/chrome|chromium|crios|edg|android/i.test(userAgent)) return "safari";
  return "chromium";
}

/** The codec the engine names in an `unsupported` message ("This device cannot decode H.265 (HEVC) video (hvc1.1.6.L120.90)."). */
export function codecInMessage(message: string): { kind: "video" | "audio"; codec: string } | undefined {
  const m = /\b(video|audio) \(([^()\s]+)\)/.exec(message);
  return m ? { kind: m[1] as "video" | "audio", codec: m[2]! } : undefined;
}

/** A refusal in catalogue terms (keys of apps/web/src/i18n/en/formats.json), built into text by `refusalText` with the app's `t`. */
export interface Refusal {
  row: FormatRow;
  /** `formats.head.*` */
  head: string;
  /** What is refused, in people's words ("ProRes 422 HQ", "AVI"). */
  what: string;
  /** `formats.next.*` */
  next: string;
  /** `formats.where.*`: the one place it does open, when there is one. */
  where?: string;
  /** `formats.target.*` */
  target: string;
  desktop: boolean;
}

const WHERE: Record<Platform, string> = { chromium: "formats.where.chromium", safari: "formats.where.safari", firefox: "formats.where.firefox", desktop: "formats.where.desktop" };
const TARGET: Record<Target, string> = { video: "formats.target.video", audio: "formats.target.audio", picture: "formats.target.picture", png: "formats.target.png" };

/**
 * Where else this row opens, one place so the sentence stays short: Chrome first (its phrase names the systems where hardware decoders exist, so
 * it also fits Chrome itself when support depends on the device), then Safari, Firefox and the desktop app where they always work.
 */
export function elsewhere(r: FormatRow, here: Platform): Platform | undefined {
  return PLATFORMS.find((p) => (p === "chromium" && r.support.chromium === "device") || (p !== here && r.support[p] === "yes"));
}

/** The sentence for a refused row on this platform. `what` overrides the row's name (a ProRes flavour, an unknown codec's own code). */
export function refusalFor(r: FormatRow, here: Platform, what = r.name): Refusal {
  const nowhere = PLATFORMS.every((p) => r.support[p] === "no");
  const head = nowhere ? "formats.head.notYet" : r.kind === "picture" ? "formats.head.picture" : r.kind === "audio" ? "formats.head.audio" : r.kind === "container" ? "formats.head.notYet" : "formats.head.video";
  const w = nowhere ? undefined : elsewhere(r, here);
  return { row: r, head, what, next: w ? "formats.next.elsewhere" : "formats.next.convert", where: w && WHERE[w], target: TARGET[r.target], desktop: here === "desktop" };
}

export type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Headline and next step, one paragraph: "This video uses H.265 (HEVC), which this browser can't play. Open it in ..., or convert it to H.264 (MP4)." */
export function refusalText(r: Refusal, t: Translate): string {
  const on = r.desktop ? "desktop" : "web";
  const head = t(r.head, { what: r.what, on });
  const next = t(r.next, { where: r.where ? t(r.where) : "", target: t(r.target) });
  return `${head} ${next}`;
}

/** FF-2: containers OverCut demuxes on every platform. A file named like one of these that still will not open is damaged or cut short, so the
 *  message says that and what to do, instead of blaming the format ("MP4 isn't supported yet"). */
const DEMUXED_EVERYWHERE = new Set(["MP4", "M4V", "MOV", "WEBM", "MKV", "M4A", "MP3", "WAV"]);
export const looksDamaged = (ext: string): boolean => DEMUXED_EVERYWHERE.has(ext.trim().toUpperCase());

/** A file the engine refused, explained: the matrix row and the sentence, with the engine's own words kept for Details. */
export class FormatRefusal extends MediaDecodeError {
  constructor(readonly refusal: Refusal, readonly technical: string) {
    super("unsupported", technical);
    this.name = "FormatRefusal";
  }
}

/**
 * Turns an engine failure into a `FormatRefusal` when the file's format (by its first bytes) or the codec the engine named is a matrix row this
 * platform refuses; anything else (a damaged file, a cancelled read) is returned unchanged.
 */
export function explainFailure(e: unknown, head: Uint8Array, name: string, here: Platform): unknown {
  if (!(e instanceof MediaDecodeError) || (e.kind !== "unsupported" && e.kind !== "invalid")) return e;
  const named = e.kind === "unsupported" ? codecInMessage(e.message) : undefined;
  if (named) {
    const what = codecDisplayName(named.codec);
    const r = codecRow(named.codec);
    if (r) return new FormatRefusal(refusalFor(r, here, what), e.message);
    // A codec the matrix does not know: say what it is and how to convert it, promise nothing else.
    const unknown: FormatRow = { id: "unknown", kind: named.kind, name: what, target: named.kind, support: { chromium: "no", safari: "no", firefox: "no", desktop: "no" } };
    return new FormatRefusal({ row: unknown, head: named.kind === "audio" ? "formats.head.audio" : "formats.head.video", what, next: "formats.next.convert", target: TARGET[named.kind], desktop: here === "desktop" }, e.message);
  }
  const r = sniffFormat(head, name);
  if (!r || r.support[here] === "yes" || r.support[here] === "still") return e; // a format that works here and still failed is damaged, not unsupported
  return new FormatRefusal(refusalFor(r, here), e.message);
}

/** A note for a file that imported, but not as people may expect (`formats.note.*`). */
export interface FormatNote {
  key: string;
  values: Record<string, string>;
}

/** True when a GIF has more than one frame. Walks the block structure (never decodes); a cut-short file counts the frames it has. */
export function gifIsAnimated(b: Uint8Array): boolean {
  if (!ascii(b, 0, "GIF8") || b.length < 13) return false;
  let p = 13;
  if (b[10]! & 0x80) p += 3 * (1 << ((b[10]! & 7) + 1));
  const skipSubBlocks = () => {
    while (p < b.length && b[p] !== 0) p += b[p]! + 1;
    p++;
  };
  let frames = 0;
  while (p < b.length) {
    const tag = b[p];
    if (tag === 0x3b) break; // trailer
    if (tag === 0x21) { p += 2; skipSubBlocks(); continue; } // extension
    if (tag !== 0x2c) break; // not a GIF block: stop
    if (++frames > 1) return true;
    const packed = b[p + 9] ?? 0;
    p += 10;
    if (packed & 0x80) p += 3 * (1 << ((packed & 7) + 1));
    p++; // LZW minimum code size
    skipSubBlocks();
  }
  return false;
}
