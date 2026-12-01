import path from "node:path";
import { defineConfig } from "@playwright/test";
import type { FlowOptions } from "./flow";

// Click-through tests of the kiosk (npm run test:flows). They run the real UI
// against the fakes in this folder: house.ts answers the Pi's /api, and
// fake/convexReact.tsx stands in for Convex. FLOW_CAPTURE_DIR also saves a
// screenshot at every step (npm run flows:capture).

// Not Vite's usual 5173, so a dev server already running can't be mistaken for this one.
const port = Number(process.env.FLOW_PORT) || 5341;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig<FlowOptions>({
  testDir: ".",
  testMatch: "**/*.flow.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: Number(process.env.FLOW_WORKERS) || 2,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  outputDir: "../../test-results/flows",
  reporter: [
    [process.env.CI ? "line" : "list"],
    ["html", { open: "never", outputFolder: "../../playwright-report/flows" }],
  ],
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  use: {
    baseURL,
    // The wall is in Busselton, and its Chromium runs with --lang=en-AU.
    timezoneId: "Australia/Perth",
    locale: "en-AU",
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      // The portrait TV: Chromium at 1080x1920, scale 1, with the IR touch frame (deploy/cannvas-kiosk).
      name: "kiosk",
      use: {
        browserName: "chromium",
        viewport: { width: 1080, height: 1920 },
        deviceScaleFactor: 1,
        hasTouch: true,
        flowDevice: "kiosk",
      },
    },
  ],
  webServer: {
    command: `pnpm exec vite --config tests/flows/vite.flows.config.ts --port ${port}`,
    cwd: path.resolve(import.meta.dirname, "../.."),
    url: baseURL,
    // Never reuse whatever else is on the port: it could be a dev server with real tokens.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
