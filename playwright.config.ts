import { defineConfig } from "@playwright/test";

/** Smoke tests against the production build (`npm run build && npm run smoke`). SMOKE_BASE_URL tests an already-running site. */
/** Specs whose pass/fail is a timing budget: they get the machine to themselves (see `projects`). */
const TIMING = /edit-during-play\.spec\.ts$/;

export default defineConfig({
  testDir: "tests/smoke",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: process.env.SMOKE_BASE_URL ?? "http://localhost:4173",
    trace: "off",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH, args: ["--no-sandbox"] } : {},
  },
  // Timing specs (a frame-lateness and audio-underrun budget measured on a 20-track project) run first and ALONE: a project runs only after the
  // projects it depends on have finished, and these two depend on each other, so no other spec shares the CPU with them. Measured on 4 cores
  // (edit-during-play, 20 runs): alone, lateP95 12-22 ms and 0 underruns every time; beside 3 other workers, lateP95 25-42 ms and underruns on
  // CI, which is the machine's load and not the app (docs/PERFORMANCE.md budgets are for an unshared core).
  projects: [
    { name: "perf-desktop", testMatch: TIMING, use: { viewport: { width: 1280, height: 800 } } },
    { name: "perf-phone", testMatch: TIMING, dependencies: ["perf-desktop"], use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: "desktop", testIgnore: TIMING, dependencies: ["perf-phone"], use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", testIgnore: TIMING, dependencies: ["perf-phone"], use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
