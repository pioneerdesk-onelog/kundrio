import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

// Regression 23.10.: workspace-setup → permissions/index → auth → next/navigation ließ den Worker in Produktion abstürzen.
it("alle Job-Module laden unter --conditions=react-server", () => {
  const app = path.join(__dirname, "../..");
  const r = spawnSync(path.join(app, "node_modules/.bin/tsx"), ["--conditions=react-server", "scripts/check-worker-imports.ts"], { cwd: app, encoding: "utf8", env: process.env });
  expect(r.stderr + r.stdout).toContain("worker-imports ok");
}, 60_000);
