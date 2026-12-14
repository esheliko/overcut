/** Picture exports in the export dialog (M2-032): animated GIF / WebP / APNG of a range, a still frame at the playhead, or an image sequence (ZIP).
 *  Logic (sizes, ranges, estimate, warnings) lives in model.ts; the encoding itself in the export worker (engine-client `image-env.ts`). */
import { probeImageFormats, type ImageFormatOption, type ImageSample } from "@app/engine-client";
import { Chips, type ChipOption } from "./Chips";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { formatBytes, formatClock, buildImageSettings, imageDefaults, imageEstimate, imageFpsSteps, imageSizeLabel, imageSpans, imageWidthSteps, loadImageChoice, saveImageChoice, type ImageChoice, type Source } from "./model";
import type { ExportSettings } from "@app/engine-client";

let probe: Promise<ImageFormatOption[]> | null = null;
const formatsOnce = (): Promise<ImageFormatOption[]> => (probe ??= probeImageFormats().catch(() => { probe = null; return []; }));

export type DialogKind = "video" | "image" | "audio";

/** Video, pictures or sound only (T2-07): a three-way switch above the settings. */
export function KindTabs({ kind, onKind }: { kind: DialogKind; onKind(k: DialogKind): void }) {
  const { t } = useI18n();
  return (
    <div className="ex-kind" role="radiogroup" aria-label={t("export.kind.label")} data-testid="export-kind">
      {(["video", "image", "audio"] as const).map((k) => (
        <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? "ex-kind-on" : ""} onClick={() => onKind(k)} data-testid={`export-kind-${k}`}>
          <Icon name={k === "video" ? "video" : k === "audio" ? "audio" : "media"} size={20} />
          <span>{t(`export.kind.${k}`)}</span>
        </button>
      ))}
    </div>
  );
}

/** One real frame (the preview's picture) compressed by the browser at `SAMPLE_WIDTH`: the size estimate's measured sample (W3-4). Null when the preview has nothing to copy. */
const SAMPLE_WIDTH = 480;
async function measureSample(): Promise<ImageSample | null> {
  try {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]');
    if (!c || !c.width || !c.height) return null;
    const out = document.createElement("canvas");
    out.width = Math.min(SAMPLE_WIDTH, c.width);
    out.height = Math.max(1, Math.round((out.width * c.height) / c.width));
    const g = out.getContext("2d");
    if (!g) return null;
    g.drawImage(c, 0, 0, out.width, out.height);
    const mid = g.getImageData(0, 0, out.width, out.height).data;
    if (!mid.some((v, i) => i % 4 !== 3 && v > 8)) return null; // all black: the preview is not drawn yet, a sample would mislead
    const px = out.width * out.height;
    const size = (type: string, q?: number) => new Promise<number | undefined>((r) => out.toBlob((b) => r(b && b.type === type ? b.size / px : undefined), type, q));
    const [png, jpeg, webp] = await Promise.all([size("image/png"), size("image/jpeg", 0.92), size("image/webp", 0.8)]);
    return png ? { width: out.width, png, jpeg, webp } : null;
  } catch {
    return null;
  }
}

const GROUPS: ImageFormatOption["group"][] = ["animated", "still", "sequence"];

export function ImageSetup({ src, playhead, locale, blocked, shot, onStart }: { src: Source; playhead: number; locale: string; blocked: boolean; shot?: string | null; onStart(s: Omit<ExportSettings, "sequence" | "sources">): void }) {
  const { t } = useI18n();
  const [options, setOptions] = useState<ImageFormatOption[] | null>(null);
  const [sample, setSample] = useState<ImageSample | null>(null);
  useEffect(() => {
    let alive = true;
    void formatsOnce().then((o) => alive && setOptions(o));
    void measureSample().then((s) => alive && setSample(s));
    return () => { alive = false; };
  }, []);
  const [choice, setChoice] = useState<ImageChoice>(() => loadImageChoice(src) ?? imageDefaults("gif", src));
  const opt = options?.find((o) => o.id === choice.format) ?? options?.[0] ?? null;
  const est = useMemo(() => (opt ? imageEstimate(choice, opt, src, playhead, sample) : null), [choice, opt, src, playhead, sample]);
  if (!options) return <div className="export-skel" role="status" aria-busy="true" data-testid="export-checking"><span className="sr-only">{t("export.checking")}</span><div className="export-skel-line" /><div className="export-skel-go" /></div>;
  if (!opt || !est) return <p className="export-error" role="alert">{t("export.err.noEncoder")}</p>;
  const group = opt.group;
  const pick = (format: ImageChoice["format"]) => setChoice(imageDefaults(format, src, choice));
  const go = () => {
    saveImageChoice(choice);
    onStart(buildImageSettings(choice, opt, src, playhead));
  };
  const inGroup = options.filter((o) => o.group === group);
  const spanLabel = (s: ImageChoice["span"]): ChipOption<string> =>
    s === "range" && src.range
      ? { value: "range", label: t("export.image.range.inout", { from: formatClock(src.range.start), to: formatClock(src.range.end) }) }
      : s === "all"
        ? { value: "all", label: t("export.image.range.all", { length: formatClock(src.seconds) }) }
        : { value: String(s), label: t("export.image.range.secs", { seconds: s }), title: t("export.image.range.from", { seconds: s }) };
  return (
    <div className="ex-image" data-testid="export-image">
      <div className="ex-hero ex-image-hero">
        <div className="ex-frame" data-testid="export-frame" style={{ aspectRatio: `${choice.width} / ${est.height}` }}>
          {shot ? <img src={shot} alt="" draggable={false} /> : <Icon name="media" size={28} />}
        </div>
        <div className="ex-hero-tx">
          <p className="export-estimate" data-testid="export-image-estimate"><strong>{t("export.image.estimate", { size: imageSizeLabel(est.bytes, group !== "still", locale) })}</strong><span className="ex-est-fmt">{t(`export.image.format.${opt.id}`)}</span></p>
          <p className="export-summary" data-testid="export-image-what">
            {group === "still"
              ? t("export.image.stillAt", { at: formatClock(est.startSeconds) })
              : t("export.image.span", { from: formatClock(est.startSeconds), to: formatClock(est.startSeconds + est.seconds), frames: est.frames })}
          </p>
          <p className="ex-source">{t("export.image.widthValue", { width: choice.width, height: est.height })}{group === "still" ? "" : ` · ${t("export.fps.value", { fps: choice.fps })}`}</p>
        </div>
      </div>
      <div className="ex-image-fields">
        <Chips label={t("export.image.type")} testid="export-image-type" value={group} onChange={(g) => pick(options.find((o) => o.group === g)!.id)}
          options={GROUPS.filter((g) => options.some((o) => o.group === g)).map((g) => ({ value: g, label: t(`export.image.group.${g}.short`), title: t(`export.image.group.${g}`) }))} />
        <Chips label={t("export.field.format")} testid="export-image-format" value={opt.id} onChange={pick}
          options={inGroup.map((o) => ({ value: o.id, label: t(`export.image.chip.${o.id}`), title: t(`export.image.format.${o.id}`) }))} />
        {group === "still" ? null : (
          <Chips label={t("export.image.range")} testid="export-image-range" value={String(choice.span)} onChange={(v) => setChoice({ ...choice, span: v === "all" || v === "range" ? v : Number(v) })}
            options={imageSpans(src).map(spanLabel)} />
        )}
        <Chips label={t("export.image.width")} testid="export-image-size" value={choice.width} onChange={(w) => setChoice({ ...choice, width: w })}
          options={imageWidthSteps(src).map((w) => ({ value: w, label: t("export.image.widthShort", { width: w }), title: t("export.image.widthValue", { width: w, height: est.heightOf(w) }) }))} />
        {group === "still" ? null : (
          <Chips label={t("export.field.fps")} testid="export-image-fps" value={choice.fps} onChange={(f) => setChoice({ ...choice, fps: f })}
            options={imageFpsSteps(src, opt.id).map((f) => ({ value: f, label: String(f), title: t("export.fps.value", { fps: f }) }))} />
        )}
      </div>
      {est.warnings.map((w) => (
        <p key={w} className="export-note ex-image-warn" role="status" data-testid="export-image-warning">
          <strong>{t(`export.image.warn.${w}.title`)}</strong> {t(`export.image.warn.${w}`, { size: formatBytes(est.bytes, locale), seconds: Math.round(est.seconds) })}
        </p>
      ))}
      {opt.id === "webp" || opt.id === "still-webp" ? <p className="export-fine">{t("export.image.webpNote")}</p> : null}
      <div className="export-footer">
        <button className="primary export-go" onClick={go} disabled={blocked} data-testid="export-go"><Icon name="export" size={20} /><span>{t(est.warnings.length ? "export.image.goAnyway" : group === "still" ? "export.image.goStill" : "export.go")}</span></button>
      </div>
    </div>
  );
}
