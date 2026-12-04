import { useState, type ReactNode } from "react";
import type { SubtitleFormat } from "@app/engine-client";
import { announce } from "../a11y/announcer";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { saveFile } from "../export/deliver";
import type { Sidecar } from "./subtitleModel";

/** On the export's done card: save the subtitles as `.srt` or `.vtt` with the video's name, to keep next to it. */
export function SidecarActions({ sidecar, videoName }: { sidecar: Sidecar; videoName: string }): ReactNode {
  const { t } = useI18n();
  const [note, setNote] = useState<string | null>(null);
  const save = async (format: SubtitleFormat) => {
    try {
      const file = await sidecar.make(format, videoName);
      const r = await saveFile(file);
      if (r === "dismissed") return;
      const m = t(r === "saved" ? "subtitles.sidecar.saved" : "subtitles.sidecar.downloaded", { name: file.name });
      setNote(m);
      announce(m);
    } catch {
      setNote(t("subtitles.sidecar.failed"));
    }
  };
  return (
    <div className="export-sidecar" role="group" aria-label={t("subtitles.sidecar")} data-testid="export-sidecar">
      <p className="export-note">{t("subtitles.sidecar.hint")}</p>
      <div className="export-actions">
        {(["srt", "vtt"] as const).map((f) => (
          <button key={f} className="export-secondary" onClick={() => void save(f)} data-testid={`export-sidecar-${f}`}>
            <Icon name="download" size={20} /><span>{t("subtitles.sidecar.save", { ext: `.${f}` })}</span>
          </button>
        ))}
      </div>
      {note && <p className="export-note" role="status" data-testid="export-sidecar-note">{note}</p>}
    </div>
  );
}
