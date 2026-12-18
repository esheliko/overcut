// Hand-written surface of the generated WebAssembly package (`npm run build:wasm` writes the real one to ../wasm-pkg).
// tsconfig `paths` and the Vite alias both map "@app/wasm-pkg": types come from here (so typecheck works before the engine is built),
// code comes from the generated package ("@app/wasm-pkg-gpu" = the same plus the GPU compositor, for Workers only). Keep in sync with crates/wasm/src/lib.rs.
declare module "@app/wasm-pkg" {
  export default function init(module?: unknown): Promise<unknown>;
  export function engine_info(): string;
  export function project_open(bytes: Uint8Array): string;
  export function project_save(project_json: string, previous: Uint8Array): Uint8Array;
  export function media_fingerprint(size: number, first: Uint8Array, last: Uint8Array): string;
  /** A CapCut project (zip, folder bundle or draft JSON) as `{project, report}` JSON (ADR 0024); throws `{code, message}`. */
  export function capcut_import(input: Uint8Array, seed: string): string;
  export function subtitles_parse(src: string, name: string): string;
  export function subtitles_write(cuesJson: string, format: string): string;
  /** The built-in effect and transition manifests (EF-20) as JSON. */
  export function effects_catalog(): string;
  /** An open project plus its undo history. Mirrors `Editor` in crates/wasm/src/lib.rs; all data is JSON strings. */
  /** Decoded frame held by the engine; `free()` releases the host frame. Mirrors `FrameRef` in crates/wasm/src/media.rs. */
  export class FrameRef {
    index(): number;
    ptsTicks(): number;
    width(): number;
    height(): number;
    gpuId(): number | undefined;
    pixels(): Uint8Array | undefined;
    free(): void;
  }
  /** Opened media file (probe + `HostDecoder`). Mirrors `MediaFile` in crates/wasm/src/media.rs. */
  export class MediaFile {
    static open(source: { length: number; read(offset: number, len: number): Promise<Uint8Array> }): Promise<MediaFile>;
    info(): string;
    videoPacketsJson(): string;
    videoDescription(): Uint8Array;
    audioDescription(): Uint8Array;
    attach(host: object, audioRate: number): void;
    setGpu(gpu: boolean): void;
    videoFrame(index: number): Promise<FrameRef>;
    audio(startSample: number, count: number): Promise<Float32Array>;
    free(): void;
  }
  export class Editor {
    constructor(projectJson: string);
    free(): void;
    apply(opJson: string, coalesce?: number): string;
    undo(): string;
    redo(): string;
    /** Keep at most `limit` undo steps (0 = unlimited); returns how many were dropped. */
    set_undo_limit(limit: number): number;
    project(): string;
    journal(): string;
    /** `FrameDescription` JSON; `ticks` is a BigInt (i64 in Rust). */
    evaluate(sequence: string, ticks: bigint, audioSamples: number): string;
    /** Snap result JSON for a query JSON (`docs/features/snapping.md`). */
    snap(sequence: string, params: string): string;
    take_log(): string;
    checkpoint(): string;
    static recover(baseJson: string | undefined, checkpointJson: string | undefined, log: string): Editor;
    recovery(): string | undefined;
  }
  export function capabilities(probe_json: string): string;
  /** Pitch-keeping time stretch by `num/den`; `planar` and the result hold `channels` equal-length channels one after the other. */
  export function stretch_audio(planar: Float32Array, channels: number, rate: number, num: number, den: number): Float32Array;
  export function stretch_audio_ramped(planar: Float32Array, channels: number, rate: number, num: number, den: number, ramp_json: string, duration: number): Float32Array;
  /** Noise reduction (`app_audio::denoise`) at `strength` 0..=1; `planar` and the result hold `channels` equal-length channels one after the other. */
  export function denoise_audio(planar: Float32Array, channels: number, rate: number, strength: number): Float32Array;
  /** Sound presets (`app_audio::fx`) in order (`fx_json`: `[{"preset":"podcast","amount":1}]`); `planar` and the result hold `channels` equal-length channels one after the other. */
  /** Sound presets and voice effects in order (`[{"preset":..,"amount":..} | {"effect":..,"amount":..}]`). */
  /** Beat detection (`app_audio::beats`): `{"bpm": number, "beats": number[]}` (seconds from the first sample; bpm 0 and no beats when there is no pulse). */
  export function detect_beats(mono: Float32Array, rate: number): string;
  export function audio_fx(planar: Float32Array, channels: number, rate: number, fx_json: string): Float32Array;
  /** Proxy job logic (ADR 0016). Mirrors `proxy_plan` / `proxy_resume` / `proxy_step` in crates/wasm/src/media.rs; JSON in and out. */
  export function proxy_plan(input_json: string): string;
  export function proxy_resume(shape_json: string, manifest_json: string, files: Uint32Array): string;
  export function proxy_step(job_json: string, event_json: string): string;
  /** Auto captions' step machine (M3 T1-02). Mirrors `SpeechJob` in crates/wasm/src/speech.rs. */
  export class SpeechJob {
    constructor(audio: Float32Array, generationConfig: string, vocab: string, options: string);
    free(): void;
    request(): string;
    mel(): Float32Array;
    encoded(): void;
    decoded(logits: Float32Array, attention: Float32Array): void;
    progress(): number;
    result(): string;
  }
  /** A waveform extraction. Mirrors `PeaksJob` in crates/wasm/src/lib.rs. */
  export class PeaksJob {
    constructor(sampleRate: number, channels: number, resume: Uint8Array);
    free(): void;
    next_frame(): number;
    push(pcm: Int16Array): void;
    snapshot(): Uint8Array;
    finish(): Uint8Array;
  }
  /** A parsed peaks file. Mirrors `PeaksView`. */
  export class PeaksView {
    constructor(bytes: Uint8Array);
    free(): void;
    sample_rate(): number;
    frames(): number;
    complete(): boolean;
    columns(startFrame: number, framesPerPx: number, count: number): Int16Array;
  }
}

/** The package the compositing Workers load (`npm run build:wasm` writes it to ../wasm-pkg/gpu): everything above plus the GPU compositor (cargo feature `render`). */
declare module "@app/wasm-pkg-gpu" {
  export * from "@app/wasm-pkg";
  export { default } from "@app/wasm-pkg";
  /** The GPU compositor on an OffscreenCanvas (WebGPU, else WebGL2). Mirrors `GpuRenderer` in crates/wasm/src/render.rs. */
  export class GpuRenderer {
    static create(canvas: OffscreenCanvas, prefer: string): Promise<GpuRenderer>;
    info(): string;
    alloc_stats(): string;
    resize(w: number, h: number): void;
    begin(): void;
    set_transparent(on: boolean): void;
    set_transparent_preview(on: boolean): void;
    set_background(mode: number, r: number, g: number, b: number, blur: number): void;
    add_rgba(rgba: Uint8Array, w: number, h: number, params: Float64Array, key: number): void;
    add_resident(w: number, h: number, params: Float64Array, key: number): boolean;
    uploads(): number;
    add_external(source: unknown, w: number, h: number, params: Float64Array): void;
    add_adjustment(w: number, h: number, params: Float64Array): void;
    add_group(w: number, h: number, params: Float64Array): void;
    prepare_effect(id: string): void;
    add_effect(id: string, params: Float64Array, n: number, time: number): void;
    set_transition(id: string, progress: number, params: Float64Array, n: number, time: number): void;
    /** Format 2 LUTs: a .cube file (returns `{"dims","size","title"}` JSON), raw data, removal, and binding one to the effect added last. */
    set_lut_cube(key: string, text: string): string;
    set_lut(key: string, dims: number, size: number, data: Float32Array): void;
    remove_lut(key: string): void;
    effect_lut(key: string): void;
    render(seqW: number, seqH: number, outW: number, outH: number, present: boolean): void;
    read_rgba8(seqW: number, seqH: number, outW: number, outH: number, dest: Uint8Array): Promise<void>;
    free(): void;
  }
  /** Image export encoders (GIF, APNG, PNG, animated WebP container, ZIP sequence). Mirrors `ImageEncoder` in crates/wasm/src/image_export.rs. */
  export class ImageEncoder {
    constructor(kind: string, width: number, height: number, fpsNum: number, fpsDen: number, frames: number, loops: number, dither: boolean, stem: string, ext: string);
    rgba(): boolean;
    push(frame: Uint8Array): Uint8Array;
    finish(): Uint8Array;
    patch_count(): number;
    patch_offset(i: number): number;
    patch_bytes(i: number): Uint8Array;
    free(): void;
  }
  export function encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array;
  /** Text clips to pixels (M3 T1-03): fonts, shaping, bidi, wrap, raster. Mirrors `TextEngine` in crates/wasm/src/text.rs. */
  export class TextEngine {
    constructor();
    static font_file(name: string): string | undefined;
    static fonts_needed(contentJson: string): string;
    /** M3 T1-06/T2-01: `{alpha, dy, scale, key, cache}` of the clip `local` ticks after its start in a clip `length` ticks long. */
    static frame(contentJson: string, local: number, length: number): string;
    add_font(name: string, bytes: Uint8Array): void;
    has_font(name: string): boolean;
    render(contentJson: string, canvasW: number, canvasH: number, scale: number): Uint8Array;
    render_at(contentJson: string, canvasW: number, canvasH: number, scale: number, local: number, length: number): Uint8Array;
    last_width(): number;
    last_height(): number;
    last_missing(): string;
    free(): void;
  }
}
