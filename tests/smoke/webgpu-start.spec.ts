import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * The app starts and shows a clip in a browser that has WebGPU but cannot do everything the preview needs with it. Headless Chromium with a
 * software adapter refuses to import a WebCodecs `VideoFrame` into a texture, and wgpu panics on that refusal: when the WebGPU self-test ran in the
 * page's own WebAssembly instance, that panic left the instance trapping ("RuntimeError: unreachable") and the app showed "Something went wrong".
 * The test now runs in a throwaway Worker (`webgpu-probe-entry.ts`), so the preview falls back to WebGL2 and nothing else notices.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");

const exe = process.env.PLAYWRIGHT_CHROMIUM_PATH;
test.use({ launchOptions: { ...(exe ? { executablePath: exe } : {}), args: [...(exe ? ["--no-sandbox"] : []), "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-webgpu-adapter=swiftshader"] } });

test("with WebGPU enabled the app starts and previews a clip without a page error", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one viewport is enough: this is about start-up, not layout");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.waitForTimeout(1_000);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(errors).toEqual([]);
});
