import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  ensureWorkspaceBuild,
  RIALTO_DIST_MARKER,
  RIALTO_BUILD_ARGS,
  isDevModeDist,
} from "../lib/ensure-workspace-build.mjs";

/**
 * e2e-hospitality-shards.test.mjs lists Playwright specs that import rialto,
 * which resolves to dist/. In a fresh cloud session dist/ is absent and the
 * listing fails with a module-resolution error (#10179). The test builds what
 * it needs when it is missing, and never when it is present (CI builds first).
 */
describe("ensureWorkspaceBuild", () => {
  const root = "/repo";

  it("does nothing when the marker file exists, so CI pays no build", () => {
    const run = vi.fn();
    const result = ensureWorkspaceBuild({ root, exists: () => true, run });
    expect(run).not.toHaveBeenCalled();
    expect(result).toBe("present");
  });

  it("builds the rialto closure when the marker file is missing", () => {
    const run = vi.fn(() => ({ status: 0 }));
    const exists = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const result = ensureWorkspaceBuild({ root, exists, run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      "pnpm",
      RIALTO_BUILD_ARGS,
      expect.objectContaining({ cwd: root })
    );
    expect(result).toBe("built");
  });

  it("builds rialto and its dependencies, not rialto alone", () => {
    expect(RIALTO_BUILD_ARGS).toEqual([
      "build",
      "--filter",
      "@mattbutlerengineering/rialto^...",
      "--filter",
      "@mattbutlerengineering/rialto",
    ]);
    expect(RIALTO_DIST_MARKER).toBe("packages/rialto/dist/lib/providers/index.js");
  });

  it("throws, naming the dist path and the command, when the build fails", () => {
    const run = () => ({ status: 1 });
    expect(() => ensureWorkspaceBuild({ root, exists: () => false, run })).toThrow(
      /packages\/rialto\/dist.*pnpm build --filter/s
    );
  });

  it("is wired into the shards test, so an unbuilt tree cannot rediscover #10179", () => {
    const source = readFileSync(
      new URL("./e2e-hospitality-shards.test.mjs", import.meta.url),
      "utf8"
    );
    // `async` is allowed because the shards test awaits its shard listings in the same
    // hook; `ensureWorkspaceBuild(` must still be its FIRST statement, so no listing can
    // run against an unbuilt tree.
    expect(source).toMatch(/beforeAll\((?:async )?\(\) => \{\s*ensureWorkspaceBuild\(/);
    // The listing must still assert no load errors, so it can never pass silently.
    expect(source).toContain("expect(json.errors).toEqual([]);");
    // A failed listing must report its exit code and stderr, not a JSON.parse error on
    // empty stdout (#10815). `execFile` rejects on a non-zero exit, so the catch below
    // is the only path to the parse, and it must still name both.
    expect(source).toMatch(/exited \$\{error\.code\}[\s\S]*error\.stderr/);
  });

  // vitest sets NODE_ENV=test; a child build inheriting it bundles react's dev
  // jsx runtime into rialto dist/, which Playwright then cannot load (#10815).
  it("builds with NODE_ENV=production even when the caller runs under NODE_ENV=test", () => {
    const run = vi.fn(() => ({ status: 0 }));
    const exists = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    ensureWorkspaceBuild({ root, exists, run, env: { PATH: "/bin", NODE_ENV: "test" } });
    const opts = run.mock.calls[0][2];
    expect(opts.env.NODE_ENV).toBe("production");
    expect(opts.env.PATH).toBe("/bin");
  });

  it("throws when the build exits 0 but the marker is still absent", () => {
    const run = () => ({ status: 0 });
    expect(() => ensureWorkspaceBuild({ root, exists: () => false, run })).toThrow(
      /packages\/rialto\/dist/
    );
  });

  // A cloud session's postinstall leaves a development-mode dist behind, so the
  // marker is present yet Playwright cannot load it (#10837). Presence is not
  // the property; mode is.
  describe("a development-mode dist", () => {
    const devChunks = () => ["jsx-dev-runtime-DHIiRoDG.js", "Checkbox-BKvFUtWy.js"];
    const prodChunks = () => ["Checkbox-BKvFUtWy.js", "DataTable-GIJvJ4hb.js"];

    it("is detected by its jsx-dev-runtime chunk", () => {
      expect(isDevModeDist({ root, list: devChunks })).toBe(true);
      expect(isDevModeDist({ root, list: prodChunks })).toBe(false);
      expect(
        isDevModeDist({
          root,
          list: () => {
            throw new Error("ENOENT");
          },
        })
      ).toBe(false);
    });

    it("is rebuilt even though the marker is present", () => {
      const run = vi.fn(() => ({ status: 0 }));
      const list = vi.fn().mockReturnValueOnce(devChunks()).mockReturnValue(prodChunks());
      const result = ensureWorkspaceBuild({ root, exists: () => true, run, list });
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0][2].env.NODE_ENV).toBe("production");
      expect(result).toBe("built");
    });

    it("throws when the rebuild leaves a development-mode dist behind", () => {
      const run = () => ({ status: 0 });
      expect(() =>
        ensureWorkspaceBuild({ root, exists: () => true, run, list: devChunks })
      ).toThrow(/development-mode/);
    });

    it("leaves a production dist alone, so CI pays no build", () => {
      const run = vi.fn();
      const result = ensureWorkspaceBuild({ root, exists: () => true, run, list: prodChunks });
      expect(run).not.toHaveBeenCalled();
      expect(result).toBe("present");
    });
  });
});
