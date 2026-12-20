import mikecannLint from "mikecann-lint";

// cloudflare/worker.ts has its own wrangler types and sits outside the tsconfigs.
// Playwright's reports hold its bundled trace viewer, which isn't our code.
export default await mikecannLint({
  root: import.meta.dirname,
  untyped: ["cloudflare/**"],
  ignores: ["playwright-report/**", "test-results/**", "flow-screens/**"],
});
