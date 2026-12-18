import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/** PM-15 CapCut import (docs/features/capcut-import.md): Projects > Import file > CapCut project reads a CapCut desktop draft, opens it as a new project and says what came over. Needs a build with the engine. */
const FIXTURE = resolve("crates/interchange/fixtures/capcut-mac-9.json");
const ready = async (page: Page) => {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; });
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
};
const menu = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: item }).click();
};
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
type Clip = { media: string; text?: unknown; adjustment?: boolean; transition?: unknown };
type Track = { kind: string; clips: Clip[] };
const tracks = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __overcutStore?: { getState(): { project: { sequences: { tracks: Track[] }[] } | null } } }).__overcutStore?.getState().project;
  if (!p) return [];
  return p.sequences[0]!.tracks.map((t) => ({ kind: t.kind, clips: t.clips.length, titles: t.clips.filter((c) => c.text).length, layers: t.clips.filter((c) => c.adjustment).length, transitions: t.clips.filter((c) => c.transition).length }));
});

test("CapCut import: pick a draft, it opens as a new project with a plain report", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await ready(page);
  await menu(page, "Projects");

  // Import file is one button with two choices: an OverCut file or a CapCut project.
  await page.getByTestId("projects-open-file").click();
  await expect(page.getByTestId("project-import-overcut")).toBeVisible();
  await page.getByTestId("project-import-capcut").click();
  const dialog = page.getByTestId("capcut-dialog");
  await expect(dialog).toBeVisible();
  // It says where CapCut keeps its projects, and that phone projects need CapCut's cloud first.
  await expect(dialog).toContainText("com.lveditor.draft");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);

  // A file that is not a CapCut project gets a plain error, and the dialog stays open to try again.
  let chooser = page.waitForEvent("filechooser");
  await page.getByTestId("capcut-pick-file").click();
  await (await chooser).setFiles({ name: "draft_content.json", mimeType: "application/json", buffer: Buffer.from('{"hello": 1}') });
  await expect(page.getByTestId("capcut-error")).toBeVisible({ timeout: 20_000 });

  chooser = page.waitForEvent("filechooser");
  await page.getByTestId("capcut-pick-file").click();
  await (await chooser).setFiles(FIXTURE);

  // The editor opens the new project, named after the CapCut draft (this one has no name: "CapCut project"), and the report says what came over.
  await expect(page.getByLabel("Project name")).toHaveValue("CapCut project", { timeout: 20_000 });
  const report = page.getByTestId("capcut-report");
  await expect(report).toBeVisible();
  await expect(page.getByTestId("capcut-brought")).toContainText("clips");
  await expect(page.getByTestId("capcut-brought")).toContainText("titles");
  await expect(page.getByTestId("capcut-close")).toBeVisible();
  await expect(page.getByTestId("capcut-left")).toBeVisible();
  await expect(page.getByTestId("capcut-files")).toBeVisible();
  expect(await overflowX(page)).toBeLessThanOrEqual(0);

  await expect.poll(async () => (await tracks(page)).length, { timeout: 10_000 }).toBeGreaterThan(0); // the editor loads the project a moment after it opens
  const t = await tracks(page);
  expect(t.reduce((n, x) => n + x.titles, 0)).toBe(2);
  expect(t.reduce((n, x) => n + x.layers, 0)).toBeGreaterThanOrEqual(2); // the VHS effect and the black & white filter
  expect(t.reduce((n, x) => n + x.transitions, 0)).toBe(1);
  expect(t.some((x) => x.kind === "audio" && x.clips > 0)).toBe(true);

  // "Later" closes it; the media is not on this device, so the usual "Choose files" note stays.
  await page.getByTestId("capcut-later").click();
  await expect(report).toHaveCount(0);
  await expect(page.getByTestId("offline-note")).toBeVisible();
  await expect(page.getByTestId("locate-files")).toBeVisible();

  // It is a real project in the library.
  await menu(page, "Projects");
  await expect(page.getByTestId("project-card").filter({ hasText: "CapCut project" })).toHaveCount(1);
  expect(errors).toEqual([]);
});
