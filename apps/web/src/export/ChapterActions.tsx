import { useState, type ReactNode } from "react";
import { chapterClock, chaptersFitVideoSites, chaptersText, chaptersVtt, firstChapterStretch, type ExportChapter } from "@app/engine-client";
import { announce } from "../a11y/announcer";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { saveFile } from "./deliver";

/** `Holiday.mp4` -> `Holiday.chapters.vtt` / `Holiday.chapters.txt`, to keep next to the video. */
export function chapterFileName(videoName: string, ext: "vtt" | "txt"): string {
  const dot = videoName.lastIndexOf(".");
  return `${dot > 0 ? videoName.slice(0, dot) : videoName}.chapters.${ext}`;
}

/**
 * On the export's done card (M3 T2-06): the chapters that are in the video, also as files. "Save .vtt" (WebVTT chapters, for a web player's
 * `<track kind="chapters">`), "Save .txt" and "Copy" (the `00:00 Title` lines a video site reads from the description). Says when the first chapter was
 * started at 00:00 although its marker is later, and when video sites will probably ignore the list (fewer than 3, or one shorter than 10 s).
 */
export function ChapterActions({ chapters, videoName }: { chapters: readonly ExportChapter[]; videoName: string }): ReactNode {
  const { t } = useI18n();
  const [note, setNote] = useState<string | null>(null);
  const say = (m: string) => { setNote(m); announce(m); };
  const save = async (ext: "vtt" | "txt") => {
    try {
      const file = new File([ext === "vtt" ? chaptersVtt(chapters) : chaptersText(chapters)], chapterFileName(videoName, ext), { type: ext === "vtt" ? "text/vtt" : "text/plain" });
      const r = await saveFile(file);
      if (r !== "dismissed") say(t(r === "saved" ? "export.chapters.saved" : "export.chapters.downloaded", { name: file.name }));
    } catch {
      say(t("export.chapters.failed"));
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(chaptersText(chapters)); say(t("export.chapters.copied")); } catch { say(t("export.chapters.copyFailed")); }
  };
  const stretch = firstChapterStretch(chapters);
  return (
    <div className="export-sidecar" role="group" aria-label={t("export.chapters", { count: chapters.length })} data-testid="export-chapters">
      <p className="export-note">
        {t("export.chapters.hint", { count: chapters.length })}
        {stretch >= 1_000_000 && <> {t("export.chapters.first", { time: chapterClock(stretch) })}</>}
        {!chaptersFitVideoSites(chapters) && <> {t("export.chapters.sites")}</>}
      </p>
      <div className="ex-chapter-actions">
        {(["vtt", "txt"] as const).map((ext) => (
          <button key={ext} className="export-secondary" onClick={() => void save(ext)} aria-label={t("export.chapters.save", { ext: `.${ext}` })} title={t("export.chapters.save", { ext: `.${ext}` })} data-testid={`export-chapters-${ext}`}>
            <Icon name="download" size={20} /><span>.{ext}</span>
          </button>
        ))}
        <button className="export-secondary" onClick={() => void copy()} aria-label={t("export.chapters.copy")} title={t("export.chapters.copy")} data-testid="export-chapters-copy"><Icon name="copy" size={20} /><span>{t("export.chapters.copyShort")}</span></button>
      </div>
      {note && <p className="export-note" role="status" data-testid="export-chapters-note">{note}</p>}
    </div>
  );
}
