import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverRlsIntegrationSuites } from "../discover-rls-integration-suites.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const SCRIPT = resolve(ROOT, "scripts/discover-rls-integration-suites.mjs");
const RESERVATIONS_ROOT = resolve(ROOT, "services/reservations");

const tempDirs = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeServiceFixture(files) {
  const dir = mkdtempSync(join(tmpdir(), "rls-discover-"));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(dir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

describe("discoverRlsIntegrationSuites (#13167)", () => {
  it("finds nested DATABASE_URL-gated *.test.ts files, sorted as POSIX paths", () => {
    const fixture = makeServiceFixture({
      "src/services/z-suite.integration.test.ts":
        'describe.skipIf( ! DATABASE_URL )("z", () => {});\n',
      "src/routes/a-suite.integration.test.ts":
        'describe.skipIf(!process.env.DATABASE_URL)("a", () => {});\n',
      "src/routes/b-suite.integration.test.ts": 'describe.skipIf(!DATABASE_URL)("b", () => {});\n',
      "src/routes/mocked.integration.test.ts": 'describe("mocked", () => {});\n',
      "src/routes/helper.ts": 'describe.skipIf(!DATABASE_URL)("not a test file", () => {});\n',
    });

    expect(discoverRlsIntegrationSuites(fixture)).toEqual([
      "src/routes/a-suite.integration.test.ts",
      "src/routes/b-suite.integration.test.ts",
      "src/services/z-suite.integration.test.ts",
    ]);
  });

  it("returns [] when no suites match or src/ is missing", () => {
    const empty = makeServiceFixture({
      "src/unit.test.ts": 'describe("unit", () => {});\n',
    });
    expect(discoverRlsIntegrationSuites(empty)).toEqual([]);

    const missingSrc = makeServiceFixture({});
    expect(discoverRlsIntegrationSuites(missingSrc)).toEqual([]);
  });

  it("exits non-zero with a clear stderr message when CLI discovers 0 suites", () => {
    const empty = makeServiceFixture({
      "src/unit.test.ts": 'describe("unit", () => {});\n',
    });
    let stderr = "";
    let code = 0;
    try {
      execFileSync(process.execPath, [SCRIPT, "--service-root", empty], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      code = err.status ?? 1;
      stderr = String(err.stderr ?? "");
    }
    expect(code).toBe(1);
    expect(stderr).toContain("found 0 DATABASE_URL-gated suites");
  });

  it("discovers all real services/reservations DATABASE_URL-gated suites and excludes mocked suites", () => {
    const suites = discoverRlsIntegrationSuites(RESERVATIONS_ROOT);
    expect(suites.length).toBeGreaterThanOrEqual(20);
    expect(suites).toContain("src/routes/rls-owner-enforcement.integration.test.ts");
    expect(suites).toContain("src/routes/rls-isolation.integration.test.ts");
    expect(suites).toContain("src/routes/rls-route-sweep.integration.test.ts");
    expect(suites).toContain("src/services/lapsed-guest-cron.rls.integration.test.ts");
    expect(suites).not.toContain("src/routes/events.integration.test.ts");
    for (const rel of suites) {
      expect(existsSync(join(RESERVATIONS_ROOT, rel)), `${rel} should exist`).toBe(true);
    }
  });
});
