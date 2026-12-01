import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import kiosk from "../../vite.config.ts";

// The kiosk for the flow tests (npm run test:flows). It runs the real app, but
// "convex/react" is swapped for an in-page fake (fake/convexReact.tsx), and the
// browser's /api calls never leave Playwright (house.ts answers them). Nothing
// here can reach the production deployment, the Pi or the house.
const here = import.meta.dirname;

// Set before Vite reads the environment, so neither the shell nor a copied
// .env.local can point this at a real deployment. envDir below has no .env files.
process.env.VITE_CONVEX_URL = "https://flows.invalid";
process.env.VITE_CONVEX_SITE_URL = "https://flows.invalid";
process.env.VITE_CANNVAS_DEVICE_TOKEN = "flows-device-token";
process.env.VITE_CANNVAS_DEVICE_ID = "flows";
delete process.env.VITE_SENTRY_RELEASE;
delete process.env.VITE_IDLE_TIMEOUT_MS;

export default defineConfig(({ command }) => {
  if (command === "build") throw new Error("tests/flows/vite.flows.config.ts is for the flow tests' dev server only. Build the kiosk with pnpm build:mirror.");
  return mergeConfig(kiosk, {
    mode: "flows",
    envDir: resolve(here, "fake"),
    // Its own cache, so it can run next to a normal dev server.
    cacheDir: resolve(here, "../../node_modules/.vite-flows"),
    plugins: [{
      // The app's own imports of convex/react get the fake. Packages keep the
      // real one: convex-helpers is handed the fake's useQueries by DataProvider.
      name: "cannvas-flows-fake-convex",
      enforce: "pre",
      resolveId(source: string, importer: string | undefined) {
        if (source === "convex/react" && importer && !importer.includes("/node_modules/")) return resolve(here, "fake/convexReact.tsx");
        return null;
      },
    }],
    server: { host: "127.0.0.1", strictPort: true },
  });
});
