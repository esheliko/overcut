import type { Op, Project } from "@app/engine-client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "../i18n";
import { Modal } from "../ProjectDialogs";
import { collectOps, collectPercent, formatBytes, planCollect, usedMediaIds, type CollectPlan } from "./collect-plan";
import { collectSupport, namesIn, pickTarget, runCollect, type CollectTarget } from "./collect";

type Phase =
  | { at: "choose" }
  | { at: "copying"; folder: string; done: number; name: string }
  | { at: "done"; folder: string; count: number }
  | { at: "cancelled" }
  | { at: "failed"; file: string; reason: string };

// Two 44 px+ choice rows; styles.css belongs to the layout lane this wave, so the few rules live here.
const row: CSSProperties = { display: "flex", alignItems: "flex-start", gap: 12, minBlockSize: 44, padding: "10px 12px", border: "1px solid var(--line-strong)", borderRadius: "var(--radius-sm)", cursor: "pointer" };
const radio: CSSProperties = { inlineSize: 20, blockSize: 20, marginBlockStart: 2, flex: "none", accentColor: "var(--accent)" };
const grow: CSSProperties = { display: "flex", flexDirection: "column", gap: 2, minInlineSize: 0, overflowWrap: "anywhere" };
const bar: CSSProperties = { inlineSize: "100%", blockSize: 12 };

/**
 * "Collect media…" (M2-052, `docs/features/collect.md`): keep the files where they are (the default) or copy every file the timeline uses into one
 * folder and point the project at the copies (one undo step). Shows the size first, then progress with Cancel; cancel or failure changes nothing.
 */
export function CollectDialog({ project, fileOf, onApply, onClose }: { project: Project; fileOf(id: string): Promise<File | null>; onApply(ops: Op[], label: string): Promise<void>; onClose(): void }) {
  const { t } = useI18n();
  const support = collectSupport();
  const [mode, setMode] = useState<"link" | "copy">("link");
  const [plan, setPlan] = useState<CollectPlan | null>(null);
  const [phase, setPhase] = useState<Phase>({ at: "choose" });
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  // Sizes come from the files themselves (cheap: no bytes are read); a file that cannot be opened now is offline.
  useEffect(() => {
    let live = true;
    const used = usedMediaIds(project);
    void Promise.all(project.media.map(async (m) => {
      const f = used.has(m.id) ? await fileOf(m.id).catch(() => null) : null;
      return { id: m.id, name: m.name, uri: m.uri, hash: m.hash ?? null, size: f ? f.size : null };
    })).then((sources) => { if (live) setPlan(planCollect(sources, used)); });
    return () => { live = false; };
  }, [project, fileOf]);

  const start = async () => {
    if (!plan) return;
    let target: CollectTarget | null;
    try { target = await pickTarget(); } catch (e) { setPhase({ at: "failed", file: "", reason: e instanceof Error ? e.message : String(e) }); return; }
    if (!target) return;
    const dest = target;
    // The names already in the folder decide the suffixes, so the plan is made again for this folder.
    const used = usedMediaIds(project);
    const sizes = new Map(plan.items.flatMap((i) => i.ids.map((id) => [id, i.size] as const)));
    const fresh = planCollect(project.media.map((m) => ({ id: m.id, name: m.name, uri: m.uri, hash: m.hash ?? null, size: sizes.get(m.id) ?? null })), used, await namesIn(dest).catch(() => []));
    const ctl = new AbortController();
    stop.current = ctl;
    setPhase({ at: "copying", folder: dest.name, done: 0, name: fresh.items[0]?.name ?? "" });
    const desktopPath = (id: string) => { const m = project.media.find((x) => x.id === id); return m?.uri.startsWith("path:") ? m.uri.slice(5) : null; };
    const res = await runCollect(fresh.items, async (id) => (dest.kind === "desktop" ? desktopPath(id) : fileOf(id)), dest, ctl.signal, (done, name) => setPhase({ at: "copying", folder: dest.name, done, name }));
    stop.current = null;
    if (!res.ok) { setPhase(res.cancelled ? { at: "cancelled" } : { at: "failed", file: res.file, reason: res.reason }); return; }
    await onApply(collectOps(project.media, res.uris), t("collect.undoLabel"));
    setPhase({ at: "done", folder: dest.name, count: fresh.items.length });
  };

  const total = plan?.total ?? 0;
  const count = plan?.items.length ?? 0;
  const blocked = !plan || count === 0 || plan.offline.length > 0 || support === "none";
  const percent = phase.at === "copying" ? collectPercent(phase.done, total) : 0;

  return (
    <Modal title={t("collect.title")} titleId="collect-title" testId="collect-dialog" onClose={() => { stop.current?.abort(); onClose(); }}>
      {phase.at === "choose" && (
        <>
          <div role="radiogroup" aria-label={t("collect.title")} style={{ display: "grid", gap: 8 }}>
            <label style={row} data-testid="collect-link">
              <input type="radio" name="collect-mode" style={radio} checked={mode === "link"} onChange={() => setMode("link")} />
              <span style={grow}><strong>{t("collect.link")}</strong><span className="export-note">{t("collect.link.note")}</span></span>
            </label>
            <label style={row} data-testid="collect-copy">
              <input type="radio" name="collect-mode" style={radio} checked={mode === "copy"} onChange={() => setMode("copy")} disabled={support === "none"} />
              <span style={grow}><strong>{t("collect.copy")}</strong><span className="export-note">{t("collect.copy.note")}</span></span>
            </label>
          </div>
          <p className="export-estimate" data-testid="collect-size" aria-live="polite">
            {!plan ? t("collect.counting") : t("collect.size", { count, size: formatBytes(total) })}
          </p>
          {support === "none" && <p className="export-note" data-testid="collect-unsupported">{t("collect.unsupported")}</p>}
          {plan && plan.offline.length > 0 && <p className="export-note" role="alert" data-testid="collect-offline">{t("collect.offline", { count: plan.offline.length, names: plan.offline.join(", ") })}</p>}
          {plan && plan.unused > 0 && <p className="export-note" data-testid="collect-unused">{t("collect.unused", { count: plan.unused })}</p>}
          {mode === "copy" && support !== "none" && <p className="export-note" data-testid="collect-space">{t("collect.space", { size: formatBytes(total) })}</p>}
          <div className="export-actions">
            {mode === "link"
              ? <button className="export-go" onClick={onClose} data-testid="collect-keep">{t("collect.keep")}</button>
              : <>
                <button className="export-secondary" onClick={onClose} data-testid="collect-cancel">{t("collect.cancel")}</button>
                <button className="export-go" onClick={() => void start()} disabled={blocked} data-testid="collect-go">{t("collect.go")}</button>
              </>}
          </div>
        </>
      )}
      {phase.at === "copying" && (
        <>
          <p className="export-note" data-testid="collect-progress-text" aria-live="polite">{t("collect.copying", { folder: phase.folder, name: phase.name })}</p>
          <progress style={bar} max={100} value={percent} aria-label={t("collect.progress")} data-testid="collect-progress" />
          <p className="export-estimate">{t("collect.percent", { percent, done: formatBytes(phase.done), size: formatBytes(total) })}</p>
          <div className="export-actions">
            <button className="export-secondary" onClick={() => stop.current?.abort()} data-testid="collect-stop">{t("collect.stop")}</button>
          </div>
        </>
      )}
      {phase.at !== "choose" && phase.at !== "copying" && (
        <>
          <p className={phase.at === "done" ? "export-estimate" : "export-note"} role={phase.at === "failed" ? "alert" : "status"} data-testid={`collect-${phase.at}`}>
            {phase.at === "done" ? t("collect.done", { count: phase.count, folder: phase.folder })
              : phase.at === "cancelled" ? t("collect.cancelled")
              : phase.file ? t("collect.failed", { name: phase.file, reason: phase.reason }) : t("collect.failedPick", { reason: phase.reason })}
          </p>
          <div className="export-actions">
            {phase.at !== "done" && <button className="export-secondary" onClick={() => setPhase({ at: "choose" })} data-testid="collect-again">{t("collect.again")}</button>}
            <button className="export-go" onClick={onClose} data-testid="collect-close">{t("collect.close")}</button>
          </div>
        </>
      )}
    </Modal>
  );
}
