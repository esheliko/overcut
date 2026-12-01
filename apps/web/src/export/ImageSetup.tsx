/** Picture exports in the export dialog (M2-032): animated GIF / WebP / APNG of a range, a still frame at the playhead, or an image sequence (ZIP).
 *  Logic (sizes, ranges, estimate, warnings) lives in model.ts; the encoding itself in the export worker (engine-client `image-env.ts`). */
import { probeImageFormats, type ImageFormatOption } from "@app/engine-client";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { formatBytes, formatClock, buildImageSettings, imageDefaults, imageEstimate, imageFpsSteps, imageSpans, imageWidthSteps, loadImageChoice, saveImageChoice, type ImageChoice, type Source } from "./model";
import type { ExportSettings } from "@app/engine-client";

let probe: Promise<ImageFormatOption[]> | null = null;
const formatsOnce = (): Promise<ImageFormatOption[]> => (probe ??= probeImageFormats().catch(() => { probe = null; return []; }));

export type DialogKind = "video" | "image";

/** Video or pictures: a two-way switch above the settings. */
export function KindTabs({ kind, onKind }: { kind: DialogKind; onKind(k: DialogKind): void }) {
  const { t } = useI18n();
  return (
    <div className="ex-kind" role="radiogroup" aria-label={t("export.kind.label")} data-testid="export-kind">
      {(["video", "image"] as const).map((k) => (
        <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? "ex-kind-on" : ""} onClick={() => onKind(k)} data-testid={`export-kind-${k}`}>
          <Icon name={k === "video" ? "video" : "media"} size={18} />
          <span>{t(`export.kind.${k}`)}</span>
        </button>
      ))}
    </div>
  );
}

export function ImageSetup({ src, playhead, locale, blocked, onStart }: { src: Source; playhead: number; locale: string; blocked: boolean; onStart(s: Omit<ExportSettings, "sequence" | "sources">): void }) {
  const { t } = useI18n();
  const [options, setOptions] = useState<ImageFormatOption[] | null>(null);
  useEffect(() => { let alive = true; void formatsOnce().then((o) => alive && setOptions(o)); return () => { alive = false; }; }, []);
  const [choice, setChoice] = useState<ImageChoice>(() => loadImageChoice(src) ?? imageDefaults("gif", src));
  const opt = options?.find((o) => o.id === choice.format) ?? options?.[0] ?? null;
  const est = useMemo(() => (opt ? imageEstimate(choice, opt, src, playhead) : null), [choice, opt, src, playhead]);
  if (!options) return <div className="export-skel" role="status" aria-busy="true" data-testid="export-checking"><span className="sr-only">{t("export.checking")}</span><div className="export-skel-line" /><div className="export-skel-go" /></div>;
  if (!opt || !est) return <p className="export-error" role="alert">{t("export.err.noEncoder")}</p>;
  const group = opt.group;
  const pick = (format: ImageChoice["format"]) => setChoice(imageDefaults(format, src, choice));
  const go = () => {
    saveImageChoice(choice);
    onStart(buildImageSettings(choice, opt, src, playhead));
  };
  const groups: ImageFormatOption["group"][] = ["animated", "still", "sequence"];
  return (
    <div className="ex-image" data-testid="export-image">
      <div className="ex-image-fields">
        <label>{t("export.field.format")}
          <select value={opt.id} onChange={(e) => pick(e.target.value as ImageChoice["format"])} data-testid="export-image-format">
            {groups.map((g) => (
              <optgroup key={g} label={t(`export.image.group.${g}`)}>
                {options.filter((o) => o.group === g).map((o) => <option key={o.id} value={o.id}>{t(`export.image.format.${o.id}`)}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {group === "still" ? null : (
          <label>{t("export.image.range")}
            <select value={String(choice.span)} onChange={(e) => setChoice({ ...choice, span: e.target.value === "all" ? "all" : Number(e.target.value) })} data-testid="export-image-range">
              {imageSpans(src).map((s) => <option key={String(s)} value={String(s)}>{s === "all" ? t("export.image.range.all", { length: formatClock(src.seconds) }) : t("export.image.range.from", { seconds: s })}</option>)}
            </select>
          </label>
        )}
        <label>{t("export.image.width")}
          <select value={choice.width} onChange={(e) => setChoice({ ...choice, width: Number(e.target.value) })} data-testid="export-image-size">
            {imageWidthSteps(src).map((w) => <option key={w} value={w}>{t("export.image.widthValue", { width: w, height: est.heightOf(w) })}</option>)}
          </select>
        </label>
        {group === "still" ? null : (
          <label>{t("export.field.fps")}
            <select value={choice.fps} onChange={(e) => setChoice({ ...choice, fps: Number(e.target.value) })} data-testid="export-image-fps">
              {imageFpsSteps(src, opt.id).map((f) => <option key={f} value={f}>{t("export.fps.value", { fps: f })}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="export-summary" data-testid="export-image-what">
        {group === "still"
          ? t("export.image.stillAt", { at: formatClock(est.startSeconds) })
          : t("export.image.span", { from: formatClock(est.startSeconds), to: formatClock(est.startSeconds + est.seconds), frames: est.frames })}
      </p>
      <p className="export-estimate" data-testid="export-image-estimate"><strong>{t("export.image.estimate", { size: formatBytes(est.bytes, locale) })}</strong><span className="ex-est-fmt">{t(`export.image.format.${opt.id}`)}</span></p>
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
