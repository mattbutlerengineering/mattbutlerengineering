import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  resolveTscBin,
  resolveTsgoBin,
  resolveTypecheckEngine,
  runTypecheckProjects,
} from "../run-typecheck.mjs";

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "run-typecheck.mjs");

describe("run-typecheck.mjs", () => {
  let dir;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "run-typecheck-"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", private: true }));
    writeFileSync(join(dir, "good-a.ts"), "export const a: number = 1;\n");
    writeFileSync(join(dir, "good-b.ts"), "export const b: string = 'ok';\n");
    writeFileSync(join(dir, "bad.ts"), "export const broken: number = 'nope';\n");

    const base = { compilerOptions: { strict: true, noEmit: true, skipLibCheck: true } };
    writeFileSync(join(dir, "tsconfig.a.json"), JSON.stringify({ ...base, files: ["good-a.ts"] }));
    writeFileSync(join(dir, "tsconfig.b.json"), JSON.stringify({ ...base, files: ["good-b.ts"] }));
    writeFileSync(join(dir, "tsconfig.bad.json"), JSON.stringify({ ...base, files: ["bad.ts"] }));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("resolves typescript/bin/tsc via the scripts fallback when cwd has none", () => {
    expect(resolveTscBin(dir)).toMatch(/typescript\/bin\/tsc$/);
  });

  it("fails closed when invoked with no projects", async () => {
    let err = "";
    const code = await runTypecheckProjects([], {
      cwd: dir,
      writeStderr: (t) => {
        err += t;
      },
    });
    expect(code).toBe(1);
    expect(err).toContain("Usage:");
  });

  it("passes when every tsconfig succeeds in parallel", async () => {
    let out = "";
    let err = "";
    const code = await runTypecheckProjects(["tsconfig.a.json", "tsconfig.b.json"], {
      cwd: dir,
      writeStdout: (t) => {
        out += t;
      },
      writeStderr: (t) => {
        err += t;
      },
    });
    expect(code).toBe(0);
    expect(out).toBe("");
    expect(err).toBe("");
  });

  it("fails and surfaces diagnostics when any tsconfig has a type error", async () => {
    let out = "";
    let err = "";
    const code = await runTypecheckProjects(["tsconfig.a.json", "tsconfig.bad.json"], {
      cwd: dir,
      writeStdout: (t) => {
        out += t;
      },
      writeStderr: (t) => {
        err += t;
      },
    });
    expect(code).toBe(1);
    expect(out + err).toContain("TS2322");
  });

  it("works as a CLI entrypoint", () => {
    const res = spawnSync(process.execPath, [SCRIPT_PATH, "tsconfig.a.json", "tsconfig.b.json"], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(res.status).toBe(0);
  });

  describe("engine selection (MBE_TYPECHECK_ENGINE)", () => {
    it("defaults to tsc when unset, empty, or tsc, and selects tsgo when set to tsgo", () => {
      expect(resolveTypecheckEngine({})).toBe("tsc");
      expect(resolveTypecheckEngine({ MBE_TYPECHECK_ENGINE: "" })).toBe("tsc");
      expect(resolveTypecheckEngine({ MBE_TYPECHECK_ENGINE: "tsc" })).toBe("tsc");
      expect(resolveTypecheckEngine({ MBE_TYPECHECK_ENGINE: "tsgo" })).toBe("tsgo");
      expect(resolveTypecheckEngine({ MBE_TYPECHECK_ENGINE: " TSGO " })).toBe("tsgo");
    });

    it("throws on an unknown MBE_TYPECHECK_ENGINE value", () => {
      expect(() => resolveTypecheckEngine({ MBE_TYPECHECK_ENGINE: "bogus" })).toThrow(
        /MBE_TYPECHECK_ENGINE/
      );
    });

    it("fails closed with exit 1 when MBE_TYPECHECK_ENGINE is invalid", async () => {
      let err = "";
      const code = await runTypecheckProjects(["tsconfig.a.json"], {
        cwd: dir,
        env: { MBE_TYPECHECK_ENGINE: "bogus" },
        writeStderr: (t) => {
          err += t;
        },
      });
      expect(code).toBe(1);
      expect(err).toContain("MBE_TYPECHECK_ENGINE");
    });

    it("resolves @typescript/native-preview tsgo binary via scripts fallback", () => {
      expect(resolveTsgoBin(dir)).toMatch(/tsgo/);
    });

    it("passes with tsgo on valid tsconfigs and surfaces TS2322 on invalid ones", async () => {
      let out = "";
      let err = "";
      const ok = await runTypecheckProjects(["tsconfig.a.json", "tsconfig.b.json"], {
        cwd: dir,
        env: { MBE_TYPECHECK_ENGINE: "tsgo" },
        writeStdout: (t) => {
          out += t;
        },
        writeStderr: (t) => {
          err += t;
        },
      });
      expect(ok).toBe(0);
      expect(out).toBe("");
      expect(err).toBe("");

      out = "";
      err = "";
      const bad = await runTypecheckProjects(["tsconfig.a.json", "tsconfig.bad.json"], {
        cwd: dir,
        env: { MBE_TYPECHECK_ENGINE: "tsgo" },
        writeStdout: (t) => {
          out += t;
        },
        writeStderr: (t) => {
          err += t;
        },
      });
      expect(bad).toBe(1);
      expect(out + err).toContain("TS2322");
    });

    it("falls back to tsc with a warning when tsgo is requested but unavailable", async () => {
      let err = "";
      const code = await runTypecheckProjects(["tsconfig.a.json"], {
        cwd: dir,
        env: { MBE_TYPECHECK_ENGINE: "tsgo" },
        resolveTsgo: () => {
          throw new Error("tsgo missing");
        },
        writeStderr: (t) => {
          err += t;
        },
      });
      expect(code).toBe(0);
      expect(err).toContain("falling back to tsc");
    });

    it("honors explicit engine=tsc even when tsgo is installed", async () => {
      let out = "";
      let err = "";
      const code = await runTypecheckProjects(["tsconfig.a.json"], {
        cwd: dir,
        env: { MBE_TYPECHECK_ENGINE: "tsc" },
        resolveTsgo: () => {
          throw new Error("should not be called when engine is tsc");
        },
        writeStdout: (t) => {
          out += t;
        },
        writeStderr: (t) => {
          err += t;
        },
      });
      expect(code).toBe(0);
      expect(out).toBe("");
      expect(err).toBe("");
    });

    it("supports MBE_TYPECHECK_ENGINE=tsgo via the CLI entrypoint", () => {
      const res = spawnSync(process.execPath, [SCRIPT_PATH, "tsconfig.a.json", "tsconfig.b.json"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, MBE_TYPECHECK_ENGINE: "tsgo" },
      });
      expect(res.status).toBe(0);
    });
  });
});
