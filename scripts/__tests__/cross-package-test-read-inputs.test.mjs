import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Some tests read another package's file with `readFileSync`, which no import scan sees. Unless
 * turbo hashes that file, CI replays a cached pass when it changes: that is how the sidebar kept
 * linking to a page hospitality had removed (#15609).
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const READS = [
  ["@mbe/hospitality-sidenav", ["test", "test:coverage"], "apps/hospitality/src/main.tsx"],
  [
    "@mbe/agent-service",
    ["test", "test:coverage"],
    "apps/hospitality/src/i18n/catalogs/fr-CA.json",
  ],
];

describe.each(READS)("%s", (pkg, tasks, file) => {
  it(`hashes ${file} in its test tasks`, { timeout: 120_000 }, () => {
    const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
    delete env.TURBO_TOKEN;
    delete env.TURBO_TEAM;
    const out = execFileSync(
      resolve(ROOT, "node_modules/.bin/turbo"),
      ["run", ...tasks, `--filter=${pkg}`, "--dry-run=json"],
      { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
    );
    const found = JSON.parse(out).tasks.filter((t) => t.package === pkg && tasks.includes(t.task));
    expect(found.map((t) => t.task).sort()).toEqual([...tasks].sort());
    for (const { task, inputs } of found) {
      expect(Object.keys(inputs), task).toContain(`../../${file}`);
    }
  });
});
