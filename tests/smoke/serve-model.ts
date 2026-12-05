import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { ensureModel } from "./model-cache";

/**
 * Serves the pinned speech model (`ensureModel`, cached in `OVERCUT_MODEL_CACHE`) to the app at `/__e2e-models/<id>/<file>` with Range support,
 * for the `useModelsAt("/__e2e-models")` test hooks (captions, CAP check, FTU). Returns false when offline (the caller skips). The page must
 * block service workers: requests the service worker answers never reach `page.route`.
 */
export async function serveModel(page: Page, id: string): Promise<boolean> {
  const dir = await ensureModel(id);
  if (!dir) return false;
  await page.route("**/__e2e-models/**", async (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/__e2e-models\/[^/]+\//, ""));
    try {
      const body = readFileSync(join(dir, name));
      const range = /bytes=(\d+)-(\d+)/.exec(route.request().headers()["range"] ?? "");
      const headers = { "content-type": "application/octet-stream", "cross-origin-resource-policy": "same-origin" };
      if (range) await route.fulfill({ status: 206, body: body.subarray(Number(range[1]), Number(range[2]) + 1), headers: { ...headers, "content-range": `bytes ${range[1]}-${range[2]}/${body.length}` } });
      else await route.fulfill({ body: route.request().method() === "HEAD" ? "" : body, headers });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  return true;
}

export const useModelsAt = (page: Page, hook: "__overcutCaptions" | "__overcutCapCheck"): Promise<void> =>
  page.evaluate((h) => (window as unknown as Record<string, { useModelsAt(b: string): void }>)[h]!.useModelsAt("/__e2e-models"), hook);
