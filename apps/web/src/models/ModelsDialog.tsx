import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { announce } from "../a11y/announcer";
import { formatBytes } from "../export/model";
import { useI18n } from "../i18n";
import { Modal } from "../ProjectDialogs";
import { modelManager, type ModelView } from "./manager";
import { isMetered, markMeteredAsked, meteredAsked } from "./metered";
import { modelBytes as entryBytes } from "@app/engine-client";
import "./models.css";

const hostOf = (url: string): string => { try { return new URL(url, location.href).host; } catch { return ""; } };
const percent = (v: ModelView) => (v.total > 0 ? Math.min(100, Math.floor((v.done / v.total) * 100)) : 0);

/** One registry entry: what it is, its size, licence and languages (shown before any download), its state and the one action that fits. */
/** `recommended` (M5 lane N, M5A-17: Rina met "Whisper tiny · tiny · 152 MB · MIT" next to "Whisper base 291 MB" with no advice): the one plain choice,
 *  "Download (152 MB, once)", with the facts folded under Details after the button. */
function ModelRow({ v, recommended = false }: { v: ModelView; recommended?: boolean }) {
  const { t, locale } = useI18n();
  const e = v.entry;
  const name = e.name || e.id;
  const size = formatBytes(entryBytes(e), locale);
  const langs: string = e.languages === "multilingual" ? t("models.languages.multi") : String(e.languages);
  const taskText = t(`models.task.${e.task}`);
  const task = taskText.startsWith("models.task.") ? e.task : taskText; // a task this version has no words for yet
  const hosts = [...new Set(e.files.map((f) => hostOf(f.url)).filter(Boolean))].join(", ");
  const prev = useRef(v.status);
  useEffect(() => {
    if (prev.current === "downloading" && v.status === "ready") announce(t("models.readyAnnounce", { name }));
    prev.current = v.status;
  }, [v.status, name, t]);
  const state =
    v.status === "downloading" ? t("models.state.downloading", { percent: percent(v) })
    : v.status === "ready" ? t("models.state.ready", { size: formatBytes(v.stored, locale) })
    : v.status === "partial" ? t("models.state.partial", { percent: Math.min(99, Math.floor((v.stored / Math.max(1, entryBytes(e))) * 100)) })
    : t(`models.state.${v.status}`);
  const canResume = v.status === "partial" || (v.status === "failed" && v.stored > 0);
  // B0-7: on mobile data or Data Saver the first Download asks once ("Wi-Fi recommended"); the hint is on the row before the tap.
  const metered = isMetered();
  const [asking, setAsking] = useState(false);
  const start = () => {
    if (metered && !meteredAsked()) return setAsking(true);
    void modelManager.download(e.id);
  };
  const del = async () => {
    const freed = await modelManager.remove(e.id);
    announce(t("models.deleted", { name, size: formatBytes(freed, locale) }));
  };
  const facts = (
    <>
      <dl className="model-facts">
        <div><dt>{t("models.size")}</dt><dd>{size}</dd></div>
        <div><dt>{t("models.licence")}</dt><dd>{e.licence}</dd></div>
        <div><dt>{t("models.languages")}</dt><dd>{langs}</dd></div>
      </dl>
      {hosts && <p className="export-fine">{t("models.from", { host: hosts })}</p>}
    </>
  );
  const downloadText = recommended ? t("models.downloadOnce", { size }) : t("models.download", { size });
  return (
    <li className="model-row" data-testid={`model-${e.id}`} data-status={v.status} data-recommended={recommended || undefined}>
      <div className="model-head">
        <h3 className="model-name">{name}</h3>
        <span className="model-task">{task}{e.tier ? ` · ${e.tier}` : ""}</span>
      </div>
      {recommended ? <p className="model-pick" data-testid="model-recommended">{t("models.recommended")}</p> : facts}
      {metered && !asking && (v.status === "missing" || v.status === "partial" || v.status === "failed") && <p className="export-fine" data-testid="model-wifi">{t("models.wifi", { size })}</p>}
      {asking && (
        <div className="model-ask" role="group" aria-label={t("models.wifiAsk", { size })} data-testid="model-wifi-ask">
          <p>{t("models.wifiAsk", { size })}</p>
          <div className="export-actions">
            <button className="export-go" data-testid="model-wifi-go" onClick={() => { markMeteredAsked(); setAsking(false); void modelManager.download(e.id); }}>{t("models.wifiGo")}</button>
            <button className="export-secondary" data-testid="model-wifi-wait" onClick={() => setAsking(false)}>{t("models.wifiWait")}</button>
          </div>
        </div>
      )}
      <p className="model-state" role="status" data-testid="model-state">{state}</p>
      {v.status === "downloading" && (
        <div className="export-bar" role="progressbar" aria-label={t("models.progress", { name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(v)}>
          <span style={{ inlineSize: `${percent(v)}%` }} />
        </div>
      )}
      {v.status === "failed" && v.error && <p className="export-error" role="alert" data-testid="model-error">{t(`models.error.${v.error}`)}</p>}
      <div className="export-actions model-actions">
        {v.status === "missing" && <button className="export-go" data-testid="model-download" aria-label={t("models.downloadAria", { name, size })} onClick={start}>{downloadText}</button>}
        {(canResume || (v.status === "failed" && v.stored === 0)) && <button className="export-go" data-testid="model-download" aria-label={canResume ? t("models.resumeAria", { name }) : t("models.downloadAria", { name, size })} onClick={start}>{canResume ? t("models.resume") : downloadText}</button>}
        {v.status === "downloading" && <button className="export-secondary" data-testid="model-cancel" aria-label={t("models.cancelAria", { name })} onClick={() => modelManager.cancel(e.id)}>{t("models.cancel")}</button>}
        {(v.status === "ready" || v.stored > 0) && v.status !== "downloading" && <button className="export-secondary export-danger" data-testid="model-delete" aria-label={t("models.deleteAria", { name })} onClick={() => void del()}>{t("models.delete")}</button>}
      </div>
      {recommended && <details className="model-details"><summary>{t("models.details")}</summary>{facts}</details>}
    </li>
  );
}

/** App menu > AI models (T1-02): the registry with each model's state on this device. Downloads keep running when the dialog closes. */
export function ModelsDialog({ onClose, focusId }: { onClose(): void; focusId: string | null }) {
  const { t } = useI18n();
  const views = useSyncExternalStore(modelManager.subscribe, modelManager.list);
  useEffect(() => void modelManager.refresh(), []);
  // `openModels(id)`: that model's first action (Download, Resume, Cancel or Delete) takes focus once, as soon as its row shows one. This effect is
  // the dialog's, so it runs after Modal's (a child's effects run first), which focuses the heading; a row focusing itself lost to it (C3-2).
  const list = useRef<HTMLUListElement>(null);
  const focusedOnce = useRef(false);
  useEffect(() => {
    if (!focusId || focusedOnce.current) return;
    const row = [...(list.current?.children ?? [])].find((li) => (li as HTMLElement).dataset.testid === `model-${focusId}`);
    const action = row?.querySelector<HTMLButtonElement>(".model-actions button");
    if (!action) return;
    focusedOnce.current = true;
    action.focus();
  }, [focusId, views]);
  // M5A-17: with more than one model, one plain choice: the model asked for (Captions opens this dialog at its model), else the first (the
  // registry lists the phone-sized one first). Others that are not on this device wait under "More choices"; one in use or downloading stays out.
  const pick = views.find((v) => v.entry.id === focusId) ?? views[0];
  const shown = views.filter((v) => v === pick || v.status !== "missing");
  const folded = views.filter((v) => !shown.includes(v));
  return (
    <Modal title={t("models.title")} titleId="models-title" testId="models-dialog" onClose={onClose}>
      <p className="export-note">{t("models.intro")}</p>
      {views.length === 0 ? <p className="export-note" data-testid="models-empty">{t("models.empty")}</p> : (
        <>
          <ul className="model-list" ref={list}>
            {shown.map((v) => <ModelRow key={v.entry.id} v={v} recommended={views.length > 1 && v === pick} />)}
          </ul>
          {folded.length > 0 && (
            <details className="model-more" data-testid="models-more">
              <summary>{t("models.more")}</summary>
              <ul className="model-list">{folded.map((v) => <ModelRow key={v.entry.id} v={v} />)}</ul>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}
