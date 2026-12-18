import { StorageError, acquireProjectLock, newProject, openProjectSession, openProjectStorage, type Engine, type ProjectSession, type RecoveryNote, type SaveStatus } from "@app/engine-client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { reportSaveStatus } from "./errorScreen/crash";
import { useI18n } from "./i18n";
import { Icon } from "./icons";
import { usePlacedNotes } from "./layout/NoticeHost";
import { onUnfinished, setKeptOwner, unfinishedCopies } from "./media/kept";
import type { Unfinished } from "./media/keep-plan";
import { longSampleProject, sampleProject } from "./timeline/fixture";

type Hook = { session: ProjectSession; engine: Engine; kill(): void; storageKind: string };

/**
 * Opens (or recovers) the project and keeps it saved: every edit is in durable storage right after it is made, a crash is repaired on the next
 * open (`docs/features/persistence.md`). Fails soft: when storage is unavailable the editor still works and says so.
 */
export function usePersistence(engine: Engine | null, projectId: string | null) {
  const [recovered, setRecovered] = useState<RecoveryNote | null>(null);
  /** M2.1-UX-5 (B-6): say "Recovered unsaved changes" only when the last session really left unsaved work (not after a reload while "Saved"). */
  const [notify, setNotify] = useState(false);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [problem, setProblem] = useState<string | null>(null);
  const [session, setSession] = useState<ProjectSession | null>(null);
  /** Bumps when the project is replaced under the UI (undo recovery), so views re-read it. */
  const [epoch, setEpoch] = useState(0);
  /** M5 lane AM: the project is open in another tab or window. The editor is read-only meanwhile, and the lock is tried again until it is free,
   *  then the project opens here by itself (nothing typed into a stand-in project is silently lost). */
  const [locked, setLocked] = useState(false);
  const [lockTry, setLockTry] = useState(0);
  const lockedRef = useRef(false);

  useEffect(() => { lockedRef.current = false; setLocked(false); }, [projectId]);
  useEffect(() => {
    setSession(null);
    setRecovered(null);
    setNotify(false);
    if (!lockedRef.current) setProblem(null); // a retry keeps the "open in another tab" note up: no flicker
    if (!engine || !projectId) return; // no project open (the projects list is showing)
    let alive = true;
    let release: (() => void) | undefined;
    let current: ProjectSession | undefined;
    let terminate: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const e2e = new URLSearchParams(location.search).has("e2e"); // test hook: exposes the session as window.__overcut (`?e2e` also seeds one offline media item; `?e2e=bare` does not)
    const sampleParam = new URLSearchParams(location.search).get("sample");
    const sample = sampleParam !== null; // `?sample=2h` is a two-hour project (zoom and overview tests)
    void (async () => {
      try {
        release = await acquireProjectLock(projectId);
        if (!alive) return release(); // effect already torn down (React strict mode in dev)
        const storage = await openProjectStorage(projectId);
        terminate = storage.terminate;
        setKeptOwner(projectId);
        if (!alive) return terminate?.();
        const opened = await openProjectSession(engine, storage, {
          createProject: () => {
            // A new project is empty: the first import fills it (M1-032). `?sample` (tests, demos) starts with sample clips instead.
            const p = sample ? { ...(sampleParam === "2h" ? longSampleProject() : sampleProject()), name: "Untitled project" } : newProject("Untitled project");
            if (e2e && new URLSearchParams(location.search).get("e2e") !== "bare") p.media.push({ id: "00000000000000000000000000000e2e", kind: "video", name: "e2e.mp4", uri: "media/e2e.mp4", hash: null, duration: 600 * 705_600_000 });
            return p;
          },
          onStatus: (s, err) => {
            if (!alive) return;
            setStatus(s);
            reportSaveStatus(s);
            markDurable(projectId, s === "saved");
            setProblem(err ? err.message : null);
          },
          onFirstProject: () => void navigator.storage?.persist?.().catch(() => undefined),
        });
        if (!alive) return void opened.session.close().finally(() => terminate?.());
        current = opened.session;
        lockedRef.current = false;
        setLocked(false);
        setProblem(null);
        setSession(opened.session);
        reportSaveStatus("saved");
        setRecovered(opened.recovered);
        setNotify(!!opened.recovered && (opened.recovered.dropped > 0 || !wasDurable(projectId)));
        if (e2e) (window as unknown as { __overcut: Hook }).__overcut = { session: opened.session, engine, kill: () => terminate?.(), storageKind: storage.kind };
      } catch (err) {
        reportSaveStatus("error");
        if (alive) setProblem(err instanceof Error ? err.message : String(err));
        if (alive && err instanceof StorageError && err.code === "locked") {
          lockedRef.current = true;
          setLocked(true);
          retry = setTimeout(() => setLockTry((n) => n + 1), 1500);
        }
      }
    })();
    // Best effort at a clean end: fold the log into the project. If the browser cuts this short the log is still durable and the next open recovers it.
    const leave = () => void current?.close().catch(() => undefined);
    addEventListener("pagehide", leave);
    return () => {
      alive = false;
      clearTimeout(retry);
      removeEventListener("pagehide", leave);
      void current?.close().catch(() => undefined).finally(() => { terminate?.(); release?.(); });
      if (!current) release?.();
    };
  }, [engine, projectId, lockTry]);

  const undoRecovery = async () => {
    try {
      await session?.undoRecovery();
      setEpoch((n) => n + 1);
      setRecovered(null);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  };
  const dismiss = useCallback(() => setRecovered(null), []);
  return { ready: session !== null, session, epoch, recovered, notify, status, problem, locked, undoRecovery, dismiss };
}

/** Copies of imported media that are still being saved on the device (ADR 0021, M2.1 R-01). */
export function useUnfinishedCopies(): Unfinished[] {
  const [list, setList] = useState<Unfinished[]>(unfinishedCopies);
  useEffect(() => onUnfinished(setList), []);
  return list;
}

/** A copy that runs at least this long gets its note (M2.1-UX-38, audit AF-1): a sub-second copy shows only on the save pill ("Saving…"), it never
 *  takes the notice slot for a flash. */
export const SLOW_COPY_MS = 1000;
/** True once some copy has been running SLOW_COPY_MS (and while it still runs). */
function useSlowCopy(running: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!running) { setSlow(false); return; }
    const h = setTimeout(() => setSlow(true), SLOW_COPY_MS);
    return () => clearTimeout(h);
  }, [running]);
  return running && slow;
}

/**
 * "Saving a copy of clip.mp4… 55%": shown while a big copy runs, so the person knows leaving now stops it (the browser also asks before the page is
 * left). A copy cut short goes on by itself after a reload where the browser remembered the file; elsewhere the file has to be chosen again.
 */
function UnfinishedNote({ list }: { list: Unfinished[] }) {
  const { t } = useI18n();
  if (list.length === 0) return null;
  const percent = Math.min(...list.map((u) => u.percent));
  const what = list.length === 1 ? t("keep.unfinished.one", { name: list[0]?.name ?? "", percent }) : t("keep.unfinished.many", { count: list.length, percent });
  return (
    <div className="persist-note" role="status" data-testid="keep-unfinished">
      <span>{what} {t("keep.unfinished.stay")}</span>
    </div>
  );
}

/** Per project, on this device: was every edit in durable storage the last time the save status changed? Then a journal found on the next open is
 *  work that was saved (a reload, a closed tab), not unsaved work rescued after a crash. Storage unavailable: unknown, so the note shows. */
const DURABLE_KEY = "overcut.durable.";
function markDurable(id: string, saved: boolean): void {
  try { if (saved) localStorage.setItem(DURABLE_KEY + id, "1"); else localStorage.removeItem(DURABLE_KEY + id); } catch { /* not remembered: the note shows */ }
}
function wasDurable(id: string): boolean {
  try { return localStorage.getItem(DURABLE_KEY + id) === "1"; } catch { return false; }
}

/** Small, non-blocking notes: what was recovered (with an undo), why saving is not working, and a media copy that is not finished yet. */
export function PersistenceNotes({ state, extra }: { state: ReturnType<typeof usePersistence>; extra?: ReactNode }) {
  const { t } = useI18n();
  const { problem, undoRecovery, dismiss } = state;
  const recovered = state.notify ? state.recovered : null; // a quiet recovery (everything was saved) restores the work without a note
  const copies = useUnfinishedCopies();
  // A small copy is finished before anyone could leave: only one that takes a moment (SLOW_COPY_MS) is worth a note; until then the save pill says it.
  const long = useSlowCopy(copies.length > 0);
  const slow = long ? copies.filter((c) => c.percent > 0) : [];
  useEffect(() => {
    if (!recovered) return;
    const h = setTimeout(dismiss, 6000); // the note is a courtesy: it leaves on its own so it never sits over the lowest tracks
    return () => clearTimeout(h);
  }, [recovered, dismiss]);
  const box = useRef<HTMLDivElement>(null);
  const any = !!(recovered || problem || extra || slow.length > 0);
  usePlacedNotes(box, any); // one note at a time, in the notice's place, never on a lane (UX r17 UX-43)
  if (!any) return null;
  return (
    <div className="persist-notes" ref={box}>
      {extra}
      <UnfinishedNote list={slow} />
      {problem && <div className="persist-note danger" role="alert" data-testid="save-problem">{problem}</div>}
      {recovered && (
        <div className="persist-note" role="status" data-testid="recovery-note">
          <span>{t("persist.recovered")}</span>
          <button onClick={() => void undoRecovery()}>{t("persist.undo-recovery")}</button>
          <button className="icon-btn" aria-label={t("persist.dismiss")} onClick={dismiss}><Icon name="close" size={20} /></button>
        </div>
      )}
    </div>
  );
}
