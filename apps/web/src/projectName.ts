/** File names of saved projects (pure: `tests/unit/canvas.test.ts`). */
export const PROJECT_EXT = ".overcut";

/** A file name that is safe on every system: no path separators or control characters, `.overcut` appended, never empty. */
export function projectFileName(name: string): string {
  const base = Array.from(name, (ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? "" : ch)).join("").trim().replace(/\.overcut$/i, "").slice(0, 80).trim();
  return `${base || "Untitled project"}${PROJECT_EXT}`;
}

/** The name shown for an opened file ("My film.overcut" -> "My film"). */
export const nameOfFile = (file: string): string => file.replace(/\.overcut$/i, "").trim();

/**
 * M5P-49: a new project is named when its first clip lands, instead of staying "Untitled project" (every project on the home screen had that name):
 * "beach - 14 Dec" from the first clip's file, or "14 Dec - 21:40" (ASCII: Chromium saved a name with "·" as "download") when the file name is a camera's or a phone's number ("IMG_2041.jpg",
 * "VID-20261213-WA0003.mp4", "PXL_20261213_184512.mp4"). Pure; `locale` and `when` come from the caller.
 */
export function nameFromClip(fileName: string, when: Date, locale: string): string {
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(when);
  const base = fileName.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  const letters = base.replace(/[^\p{L}]/gu, "").length, digits = base.replace(/\D/g, "").length;
  const camera = /^(img|vid|pxl|dsc|dscn|dji|gopr|gp|mvi|mov|video|photo|screenshot|screen recording|whatsapp (video|image)|signal|snapchat|trim)\b/i.test(base) && digits >= 3;
  if (!base || camera || digits > letters) return `${day} - ${new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(when)}`;
  return `${base.slice(0, 40).trim()} - ${day}`;
}

/**
 * True for a name nobody chose: empty, or the projects home's "Project 14 Dec" / "Project 14 Dec 2" made in the last year (`label` is `projects.auto`,
 * with `{date}`, formatted as `autoProjectName` in projectsView.ts does).
 */
export function isPlaceholderName(name: string | null, label: string, now: Date, locale: string): boolean {
  if (name === null || name.trim() === "") return true;
  // Both the name as is and without a " 2" suffix: in en-US the date itself ends in a number ("Project Dec 14").
  const names = new Set([name.trim(), name.trim().replace(/ \d+$/, "")]);
  let fmt: Intl.DateTimeFormat;
  try { fmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }); } catch { return false; }
  for (let k = 0; k <= 366; k++) if (names.has(label.replace("{date}", fmt.format(new Date(now.getFullYear(), now.getMonth(), now.getDate() - k))))) return true;
  return false;
}
