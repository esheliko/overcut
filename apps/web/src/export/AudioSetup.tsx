/** Sound-only exports in the export dialog (M3 T2-07, AU-12): WAV, FLAC, Opus and M4A (AAC) where this device has the encoder. The same mix,
 *  presets, noise reduction and loudness as a video export. Logic (sizes, bitrates, the range) lives in model.ts; encoding in engine-client `audio-export.ts`. */
import { AUDIO_FORMATS, probeAudioFormats, type AudioExportFormat, type ExportSettings } from "@app/engine-client";
import { useEffect, useState } from "react";
import { WaveGlyph } from "./WaveGlyph";
import { Chips } from "./Chips";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { getDesktop } from "../media/sources";
import { AUDIO_CHIP, LOUDNESS_CHOICES, QUALITIES, audioDefaults, audioEstimateBytes, audioSeconds, buildAudioSettings, formatBytes, formatClock, loadAudioChoice, loadLoudness, loudnessSettings, saveAudioChoice, saveLoudness, type AudioChoice, type LoudnessChoice, type Source } from "./model";

let probe: Promise<AudioExportFormat[]> | null = null;
const formatsOnce = (): Promise<AudioExportFormat[]> => (probe ??= probeAudioFormats(48_000, undefined, Boolean(getDesktop())).catch(() => { probe = null; return ["wav", "flac"] as AudioExportFormat[]; }));

export function AudioSetup({ src, locale, blocked, onStart }: { src: Source; locale: string; blocked: boolean; onStart(s: Omit<ExportSettings, "sequence" | "sources">): void }) {
  const { t } = useI18n();
  const [options, setOptions] = useState<AudioExportFormat[] | null>(null);
  useEffect(() => {
    let alive = true;
    void formatsOnce().then((o) => alive && setOptions(o));
    return () => { alive = false; };
  }, []);
  const [picked, setChoice] = useState<AudioChoice | null>(null);
  const [loud, setLoud] = useState<LoudnessChoice>(loadLoudness);
  const choice = picked ?? (options ? audioDefaults(options, src, loadAudioChoice()) : null);
  if (!options) return <div className="export-skel" role="status" aria-busy="true" data-testid="export-checking"><span className="sr-only">{t("export.checking")}</span><div className="export-skel-line" /><div className="export-skel-go" /></div>;
  if (!choice) return <p className="export-error" role="alert">{t("export.err.noEncoder")}</p>;
  const lossy = choice.format === "aac" || choice.format === "opus";
  const bytes = audioEstimateBytes(choice, src);
  const seconds = audioSeconds(choice, src);
  const go = () => {
    saveAudioChoice(choice);
    saveLoudness(loud);
    onStart({ ...buildAudioSettings(choice, src), ...loudnessSettings(loud) });
  };
  return (
    <div className="ex-audio" data-testid="export-audio">
      <div className="ex-hero">
        <div className="ex-frame ex-audio-frame" data-testid="export-frame"><WaveGlyph /></div>
        <div className="ex-hero-tx">
          <p className="export-estimate" data-testid="export-audio-estimate">
            <strong>{t(choice.format === "flac" ? "export.audio.estimateAbout" : "export.audio.estimate", { size: formatBytes(bytes, locale) })}</strong>
            <span className="ex-est-fmt">{t(`export.audio.format.${choice.format}`)}</span>
          </p>
          <p className="export-summary" data-testid="export-audio-what">{t("export.audio.length", { length: formatClock(seconds) })}</p>
          <p className="ex-source">{t("export.audio.spec", { ext: AUDIO_FORMATS[choice.format].ext.toUpperCase() })}</p>
        </div>
      </div>
      <div className="ex-image-fields">
        <Chips label={t("export.field.format")} testid="export-audio-format" value={choice.format} onChange={(f) => setChoice({ ...choice, format: f })}
          options={options.map((f) => ({ value: f, label: AUDIO_CHIP[f], title: t(`export.audio.format.${f}`) }))} />
        {lossy ? (
          <Chips label={t("export.field.quality")} testid="export-audio-quality" value={choice.quality} onChange={(q) => setChoice({ ...choice, quality: q })}
            options={QUALITIES.map((q) => ({ value: q, label: t(`export.quality.${q}`) }))} />
        ) : null}
        {src.range ? (
          <Chips label={t("export.image.range")} testid="export-audio-range" value={choice.span} onChange={(v) => setChoice({ ...choice, span: v })}
            options={[
              { value: "range" as const, label: t("export.image.range.inout", { from: formatClock(src.range.start), to: formatClock(src.range.end) }) },
              { value: "all" as const, label: t("export.image.range.all", { length: formatClock(src.seconds) }) },
            ]} />
        ) : null}
        <Chips label={t("export.field.loudness")} testid="export-loudness" value={loud} onChange={(v) => setLoud(v as LoudnessChoice)}
          options={LOUDNESS_CHOICES.map((c) => ({ value: c, label: t(`export.loudness.${c}`), title: t(`export.loudness.${c}.title`) }))} />
      </div>
      {options.includes("aac") || options.includes("opus") ? null : <p className="export-fine" data-testid="export-audio-lossless-only">{t("export.audio.losslessOnly")}</p>}
      <div className="export-footer">
        <button className="primary export-go" onClick={go} disabled={blocked} data-testid="export-go"><Icon name="export" size={20} /><span>{t("export.audio.go")}</span></button>
      </div>
    </div>
  );
}
