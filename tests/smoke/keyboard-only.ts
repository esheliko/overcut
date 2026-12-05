import { expect, test as base, type FileChooser, type Locator, type Page } from "@playwright/test";

/**
 * M3 T1-11 (A11Y exit criterion): the keyboard-only smoke helper. A spec that imports `test` from here gets a `page` on which every pointer
 * call fails the test: page.mouse, page.touchscreen, page.click/dblclick/tap/hover/dragAndDrop, and Locator.click/dblclick/tap/hover/dragTo/check/
 * uncheck/setChecked/selectOption/fill/setInputFiles/focus. Files come in the way a keyboard user picks them: Enter on an Import control opens the
 * file chooser (`pickFiles`). Reading the page (expect, evaluate, getAttribute) is allowed; driving it is keyboard only.
 */
const LOCATOR_BANNED = ["click", "dblclick", "tap", "hover", "dragTo", "check", "uncheck", "setChecked", "selectOption", "fill", "setInputFiles", "focus"] as const;
const PAGE_BANNED = ["click", "dblclick", "tap", "hover", "dragAndDrop", "fill", "check", "uncheck", "selectOption", "setInputFiles", "focus"] as const;

function ban(obj: object, name: string, what: string): () => void {
  const o = obj as Record<string, unknown>;
  const had = Object.prototype.hasOwnProperty.call(o, name);
  const prev = o[name];
  o[name] = () => { throw new Error(`keyboard-only spec called ${what}.${name}(): drive the app with page.keyboard`); };
  return () => { if (had) o[name] = prev; else delete o[name]; };
}

export const test = base.extend({
  page: async ({ page }, use) => {
    // The web File System Access pickers are not intercepted by Playwright's file chooser: take them away so the <input type=file> / download paths run.
    await page.addInitScript(() => { for (const k of ["showOpenFilePicker", "showSaveFilePicker"]) { delete (Window.prototype as unknown as Record<string, unknown>)[k]; delete (window as unknown as Record<string, unknown>)[k]; } });
    // Turn on file chooser interception now: enabling it inside pickFiles races the key press that opens the chooser.
    const keep = () => undefined;
    page.on("filechooser", keep);
    const undo: (() => void)[] = [() => page.off("filechooser", keep)];
    const proto = Object.getPrototypeOf(page.locator("body")) as object;
    for (const n of LOCATOR_BANNED) undo.push(ban(proto, n, "locator"));
    for (const n of PAGE_BANNED) undo.push(ban(page, n, "page"));
    for (const n of ["click", "dblclick", "down", "up", "move", "wheel"]) undo.push(ban(page.mouse, n, "page.mouse"));
    undo.push(ban(page.touchscreen, "tap", "page.touchscreen"));
    try { await use(page); } finally { for (const u of undo.reverse()) u(); }
  },
});
export { expect };

/** Opens the editor on a fresh project (`?e2e=bare`: no onboarding) and waits for the engine. */
export async function openBare(page: Page, query = "e2e=bare"): Promise<void> {
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}

/** Is `target` the focused element? */
export const focused = (target: Locator): Promise<boolean> => target.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false);

/** Presses `key` (Tab by default) until `target` has focus; fails after `max` presses. Returns how many presses it took. */
export async function tabTo(page: Page, target: Locator, max = 40, key = "Tab"): Promise<number> {
  for (let i = 0; i <= max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return i;
    if (i < max) await page.keyboard.press(key);
  }
  const at = await page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return a ? `${a.tagName} ${a.getAttribute("aria-label") ?? a.textContent?.trim().slice(0, 40) ?? ""}` : "none"; });
  throw new Error(`${key} x${max} did not reach ${String(target)} (focus is on ${at})`);
}

/** Presses Enter on the focused control (an Import button) and answers the file chooser it opens with `files`. */
export async function pickFiles(page: Page, files: Parameters<FileChooser["setFiles"]>[0], key = "Enter"): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press(key)]);
  await chooser.setFiles(files);
}

/** Types into the focused field: select what is there first (Ctrl+A), then type the text. */
export async function typeInto(page: Page, text: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
}

type Track = { name: string; kind: string; muted?: boolean; solo?: boolean; clips: { id: string; media: string; start: number; duration: number; [k: string]: unknown }[] };
/** The open project as the engine has it (read only). */
export const project = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
  return (await session.editing.project()) as { sequences: { id: string; tracks: Track[] }[]; [k: string]: unknown };
});
export const tracks = async (page: Page): Promise<Track[]> => (await project(page)).sequences[0]!.tracks;
export const clipCount = async (page: Page): Promise<number> => (await tracks(page)).reduce((n, t) => n + t.clips.length, 0);
