/** The export queue panel (T1-06, EX-03): every export of this window and every stored one, with what can be done to each. Inside the export dialog. */
import { useState } from "react";
import { useI18n } from "../i18n";
import { Icon, type IconName } from "../icons";
import { canNotify, notifyOn, setNotify } from "./notify";
import { LivePicture } from "./LivePicture";

export type QueueRowState = "queued" | "running" | "pausing" | "paused" | "done" | "failed";
export interface QueueRow {
  key: string;
  label?: string;
  state: QueueRowState;
  /** 0..100 */
  percent: number;
  /** Running: time left in seconds (null while unknown). */
  left?: number | null;
  /** Queued: place in line (2 = next). */
  place?: number;
  onPause?(): void;
  onResume?(): void;
  onCancel?(): void;
  onRemove?(): void;
  onOpen?(): void;
  /** The running job: shows the frame it is on (T2-06). */
  live?: boolean;
}

/** Phones and tablets suspend a page in the background: there the panel says to keep it open. */
const suspends = (): boolean => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export function QueuePanel({ rows }: { rows: QueueRow[] }) {
  const { t } = useI18n();
  const [notify, setOn] = useState(notifyOn);
  const busy = rows.some((r) => r.state === "running" || r.state === "queued" || r.state === "pausing");
  const leftText = (s: number | null | undefined) => (s === null || s === undefined ? t("export.eta.estimating") : s >= 60 ? t("export.eta.minutes", { minutes: Math.round(s / 60) }) : t("export.eta.seconds", { seconds: s }));
  const status = (r: QueueRow): string => {
    switch (r.state) {
      case "queued": return t("export.queue.queued", { place: r.place ?? 2 });
      case "running": return t("export.queue.running", { percent: r.percent, left: leftText(r.left) });
      case "pausing": return t("export.queue.pausing");
      case "paused": return t("export.queue.paused", { percent: r.percent });
      case "done": return t("export.queue.done");
      case "failed": return t("export.queue.failed");
    }
  };
  // W3-2: every action says what it does in words (not only an icon), with the job's name in its accessible name and a tooltip.
  const act = (r: QueueRow, kind: "pause" | "resume" | "cancel" | "remove" | "open", icon: IconName, fn?: () => void) =>
    fn ? (
      <button className="export-secondary ex-q-btn" onClick={fn} data-testid={`export-q-${kind}`} aria-label={t("export.queue.action", { action: t(`export.queue.${kind}`), name: r.label ?? t("export.queue.untitled") })} title={t(`export.queue.${kind}.tip`)}>
        <Icon name={icon} size={18} /><span>{t(`export.queue.${kind}`)}</span>
      </button>
    ) : null;
  return (
    <section className="ex-queue" aria-labelledby="ex-queue-title" data-testid="export-queue">
      <h3 id="ex-queue-title" className="ex-queue-title">{t("export.queue.title")}</h3>
      <ul className="ex-q-list">
        {rows.map((r) => (
          <li key={r.key} className="ex-q-row" data-testid="export-q-row" data-state={r.state}>
            {r.live ? <LivePicture className="ex-q-thumb" testid="export-q-live" /> : null}
            <div className="ex-q-text">
              <span className="ex-q-name" data-testid="export-q-name" title={r.label ?? t("export.queue.untitled")}>{r.label ?? t("export.queue.untitled")}</span>
              <span className="ex-q-status" data-testid="export-q-status">{status(r)}</span>
              {r.state === "running" || r.state === "pausing" || r.state === "paused" ? <span className="ex-q-bar" aria-hidden="true"><span style={{ inlineSize: `${r.percent}%` }} /></span> : null}
            </div>
            <div className="ex-q-actions">
              {act(r, "open", "export", r.onOpen)}
              {act(r, "pause", "pause", r.onPause)}
              {act(r, "resume", "play", r.onResume)}
              {act(r, "cancel", "close", r.onCancel)}
              {act(r, "remove", "trash", r.onRemove)}
            </div>
          </li>
        ))}
      </ul>
      {busy && suspends() ? <p className="export-fine" data-testid="export-q-keep">{t("export.queue.keepOpen")}</p> : null}
      {canNotify() ? (
        <label className="ex-q-notify">
          <input type="checkbox" checked={notify} onChange={(e) => { const want = e.currentTarget.checked; void setNotify(want).then(setOn); }} data-testid="export-q-notify" />
          <span>{t("export.queue.notify")}<span className="export-fine ex-q-hint">{t("export.queue.notifyHint")}</span></span>
        </label>
      ) : null}
    </section>
  );
}
