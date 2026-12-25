import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The pre-push hook, precheck and `pre-commit:full` rely on
 * `--filter='...[ref]'` selecting the DEPENDENTS of a changed package. Turbo's
 * `futureFlags.filterUsingTasks` stops that (#13839), so this dry-runs the real
 * `turbo.json` against a two-package workspace and changes only the dependency.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO = join(ROOT, "node_modules/.bin/turbo");

// A git hook or a CI cache proxy must not leak into the fixture repository.
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(GIT_|TURBO_)/.test(name))
);

let dir;

const run = (bin, args) => execFileSync(bin, args, { cwd: dir, env: ENV, encoding: "utf8" });

const git = (...args) =>
  run("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=", ...args]);

function write(path, content) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function writePackage(name, extra = {}) {
  const scripts = { typecheck: "tsc --noEmit" };
  write(`packages/${name}/package.json`, JSON.stringify({ name, scripts, ...extra }));
  write(`packages/${name}/src/index.ts`, "export const a = 1;\n");
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "turbo-filter-"));
  const { packageManager } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  write("package.json", JSON.stringify({ name: "fixture", private: true, packageManager }));
  write("pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
  write(
    "pnpm-lock.yaml",
    [
      "lockfileVersion: '9.0'",
      "importers:",
      "  .: {}",
      "  packages/consumer:",
      "    dependencies:",
      "      library:",
      "        specifier: workspace:*",
      "        version: link:../library",
      "  packages/library: {}",
      "",
    ].join("\n")
  );
  copyFileSync(join(ROOT, "turbo.json"), join(dir, "turbo.json"));
  writePackage("library");
  writePackage("consumer", { dependencies: { library: "workspace:*" } });
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  write("packages/library/src/index.ts", "export const a = 2;\n");
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("turbo --filter='...[ref]' with the repo's turbo.json", () => {
  it("selects a consumer's typecheck when only its dependency changed", () => {
    const { tasks } = JSON.parse(
      run(TURBO, ["run", "typecheck", "--filter=...[HEAD]", "--dry=json"])
    );
    expect(tasks.map((task) => task.taskId)).toEqual(
      expect.arrayContaining(["library#typecheck", "consumer#typecheck"])
    );
  });
});
