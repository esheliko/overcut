/** The words of a CapCut import report (pure: tests in tests/unit/capcut-import.test.ts). Codes come from `app_interchange::capcut::Report`. */
import type { CapcutReport } from "@app/engine-client";

type T = (key: string, values?: Record<string, string | number>) => string;

export type ReportWords = {
  /** "5 clips, 2 titles, 1 sound". */
  brought: string;
  /** Close matches, one line each. */
  close: string[];
  /** Left out, one line each. */
  left: string[];
  /** How many media files the person still has to choose. */
  files: number;
  /** How many of those only exist where CapCut ran (its library, recordings, caches). */
  library: number;
};

const COUNTS = ["clips", "titles", "sounds", "transitions", "effects"] as const;

export function reportWords(r: CapcutReport, t: T, list: (parts: string[]) => string): ReportWords {
  const brought = list(COUNTS.filter((k) => r[k] > 0).map((k) => t(`capcut.count.${k}`, { count: r[k] })));
  const close = r.close.map((n) => t(`capcut.close.${n.what}`, { count: n.count }));
  if (r.titles > 0) close.push(t("capcut.close.fonts"));
  const left = r.left_out.map((n) => t(`capcut.left.${n.what}`, { count: n.count }));
  return { brought, close, left, files: r.media.length, library: r.media.filter((m) => m.capcut_library).length };
}

/** The message for a failed import (`ProjectFileError.code`). */
export function importErrorKey(code: string): string {
  const keys: Record<string, string> = { encrypted: "capcut.error.encrypted", not_capcut: "capcut.error.not_capcut", empty: "capcut.error.empty" };
  return keys[code] ?? "capcut.error.other";
}
