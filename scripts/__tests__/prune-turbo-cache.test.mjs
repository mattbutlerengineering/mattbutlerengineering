import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, writeFileSync, utimesSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MAX_MB,
  collectLiveHashes,
  collectLiveTasks,
  formatSummary,
  parseArgs,
  pruneTurboCache,
} from "../prune-turbo-cache.mjs";

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "prune-turbo-cache-"));
}

function writeCacheHash(dir, hash, { tarBytes = 1024, mtimeSec }) {
  const files = [
    [join(dir, `${hash}.tar.zst`), Buffer.alloc(tarBytes, 0x61)],
    [join(dir, `${hash}-meta.json`), JSON.stringify({ hash, duration: 100 })],
    [join(dir, `${hash}-manifest.json`), JSON.stringify({ files: [] })],
  ];
  for (const [filePath, content] of files) {
    writeFileSync(filePath, content);
    if (mtimeSec !== undefined) {
      utimesSync(filePath, mtimeSec, mtimeSec);
    }
  }
  return files.reduce(
    (sum, [, content]) =>
      sum + (typeof content === "string" ? Buffer.byteLength(content) : content.length),
    0
  );
}

describe("parseArgs", () => {
  it("uses sensible defaults when no flags are provided", () => {
    const parsed = parseArgs([]);
    expect(parsed.maxMb).toBe(DEFAULT_MAX_MB);
    expect(parsed.dryRun).toBe(false);
    expect(parsed.skipLiveHashes).toBe(false);
    expect(parsed.cacheDir).toBe(".turbo/cache");
  });

  it("parses --cache-dir, --max-mb, --dry-run, and --skip-live-hashes", () => {
    const parsed = parseArgs([
      "--cache-dir",
      "/tmp/custom-cache",
      "--max-mb=64",
      "--dry-run",
      "--skip-live-hashes",
    ]);
    expect(parsed).toEqual({
      cacheDir: "/tmp/custom-cache",
      maxMb: 64,
      dryRun: true,
      skipLiveHashes: true,
    });
  });

  it("rejects non-positive or non-numeric --max-mb", () => {
    expect(() => parseArgs(["--max-mb", "0"])).toThrow(/--max-mb/);
    expect(() => parseArgs(["--max-mb=-5"])).toThrow(/--max-mb/);
    expect(() => parseArgs(["--max-mb", "abc"])).toThrow(/--max-mb/);
  });
});

describe("collectLiveHashes", () => {
  it("extracts unique task hashes from turbo --dry-run=json output even with leading warnings", () => {
    const runner = vi.fn(() =>
      [
        "WARNING  some turbo banner line",
        JSON.stringify({
          tasks: [
            { taskId: "@mbe/types#build", hash: "aaaaaaaaaaaaaaaa" },
            { taskId: "@mbe/types#lint", hash: "bbbbbbbbbbbbbbbb" },
            { taskId: "@mbe/types#typecheck", hash: "aaaaaaaaaaaaaaaa" },
            { taskId: "@mbe/types#clean", hash: "" },
          ],
        }),
      ].join("\n")
    );

    const hashes = collectLiveHashes({ runner, cwd: "/repo" });
    expect(hashes).toEqual(new Set(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]));
    expect(runner).toHaveBeenCalledOnce();
  });

  it("fails open with an empty set and warns when turbo dry-run fails", () => {
    const warn = vi.fn();
    const runner = vi.fn(() => {
      throw new Error("turbo binary failed");
    });

    const hashes = collectLiveHashes({ runner, warn, cwd: "/repo" });
    expect(hashes.size).toBe(0);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("deferred-hash tasks (hash: null, ADR-078)", () => {
  const logFile = "packages/a/.turbo/turbo-typecheck.log";
  const runner = () =>
    JSON.stringify({
      tasks: [
        { taskId: "a#build", hash: "aaaa" },
        { taskId: "a#typecheck", hash: null, hashReason: "Deferred", logFile },
      ],
    });

  it("reports them by log file instead of dropping them", () => {
    const live = collectLiveTasks({ runner, cwd: "/repo" });
    expect([...live.hashes]).toEqual(["aaaa"]);
    expect([...live.deferredLogFiles]).toEqual([logFile]);
  });

  it("pins the newest entry of each deferred task above the size budget", () => {
    const dir = makeTempDir();
    try {
      const manifest = (hash, log, mtimeSec) => {
        writeCacheHash(dir, hash, { mtimeSec });
        const path = join(dir, `${hash}-manifest.json`);
        writeFileSync(path, JSON.stringify({ version: 1, files: { [log]: {} } }));
        utimesSync(path, mtimeSec, mtimeSec);
      };
      manifest("1111", logFile, 100);
      manifest("2222", logFile, 200);
      manifest("3333", "packages/b/.turbo/turbo-typecheck.log", 300);

      const summary = pruneTurboCache({
        cacheDir: dir,
        maxBytes: 0,
        deferredLogFiles: new Set([logFile]),
      });

      expect(summary.keptPinned).toBe(1);
      expect(existsSync(join(dir, "2222.tar.zst"))).toBe(true);
      expect(existsSync(join(dir, "1111.tar.zst"))).toBe(false);
      expect(existsSync(join(dir, "3333.tar.zst"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pruneTurboCache", () => {
  it("returns an empty summary without throwing when cacheDir does not exist", () => {
    const result = pruneTurboCache({
      cacheDir: join(tmpdir(), `missing-turbo-cache-${Date.now()}`),
      maxBytes: 1024,
      pinnedHashes: new Set(),
    });
    expect(result).toEqual({
      exists: false,
      bytesBefore: 0,
      bytesAfter: 0,
      keptPinned: 0,
      keptRecent: 0,
      deletedHashes: 0,
      deletedFiles: 0,
    });
  });

  it("always keeps 100% of pinned live hashes even when ancient and above maxBytes", () => {
    const dir = makeTempDir();
    try {
      const pinnedOld = "1111111111111111";
      const unpinnedNew = "2222222222222222";
      const pinnedBytes = writeCacheHash(dir, pinnedOld, {
        tarBytes: 4000,
        mtimeSec: 1_700_000_000,
      });
      writeCacheHash(dir, unpinnedNew, { tarBytes: 4000, mtimeSec: 1_800_000_000 });

      const result = pruneTurboCache({
        cacheDir: dir,
        maxBytes: 2000,
        pinnedHashes: new Set([pinnedOld]),
      });

      expect(result.exists).toBe(true);
      expect(result.keptPinned).toBe(1);
      expect(result.keptRecent).toBe(0);
      expect(result.deletedHashes).toBe(1);
      expect(result.deletedFiles).toBe(3);
      expect(result.bytesAfter).toBe(pinnedBytes);
      expect(existsSync(join(dir, `${pinnedOld}.tar.zst`))).toBe(true);
      expect(existsSync(join(dir, `${pinnedOld}-meta.json`))).toBe(true);
      expect(existsSync(join(dir, `${pinnedOld}-manifest.json`))).toBe(true);
      expect(existsSync(join(dir, `${unpinnedNew}.tar.zst`))).toBe(false);
      expect(existsSync(join(dir, `${unpinnedNew}-meta.json`))).toBe(false);
      expect(existsSync(join(dir, `${unpinnedNew}-manifest.json`))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("evicts oldest unpinned hashes first once maxBytes is reached and leaves non-hash files intact", () => {
    const dir = makeTempDir();
    try {
      const oldest = "0000000000000001";
      const middle = "0000000000000002";
      const newest = "0000000000000003";

      const oldestBytes = writeCacheHash(dir, oldest, { tarBytes: 3000, mtimeSec: 1_700_000_100 });
      const middleBytes = writeCacheHash(dir, middle, { tarBytes: 3000, mtimeSec: 1_700_000_200 });
      const newestBytes = writeCacheHash(dir, newest, { tarBytes: 3000, mtimeSec: 1_700_000_300 });

      // Unknown metadata file / subdirectory that Turbo might introduce later
      writeFileSync(join(dir, "README.txt"), "keep me");
      mkdirSync(join(dir, "extra-dir"));

      const result = pruneTurboCache({
        cacheDir: dir,
        maxBytes: newestBytes + middleBytes + 10,
        pinnedHashes: new Set(),
      });

      expect(result.keptPinned).toBe(0);
      expect(result.keptRecent).toBe(2);
      expect(result.deletedHashes).toBe(1);
      expect(result.bytesBefore).toBe(oldestBytes + middleBytes + newestBytes);
      expect(result.bytesAfter).toBe(middleBytes + newestBytes);

      expect(existsSync(join(dir, `${newest}.tar.zst`))).toBe(true);
      expect(existsSync(join(dir, `${middle}.tar.zst`))).toBe(true);
      expect(existsSync(join(dir, `${oldest}.tar.zst`))).toBe(false);
      expect(existsSync(join(dir, "README.txt"))).toBe(true);
      expect(existsSync(join(dir, "extra-dir"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports --dry-run without deleting files from disk", () => {
    const dir = makeTempDir();
    try {
      const deadHash = "deadbeefdeadbeef";
      writeCacheHash(dir, deadHash, { tarBytes: 5000, mtimeSec: 1_700_000_000 });

      const result = pruneTurboCache({
        cacheDir: dir,
        maxBytes: 100,
        pinnedHashes: new Set(),
        dryRun: true,
      });

      expect(result.deletedHashes).toBe(1);
      expect(result.deletedFiles).toBe(3);
      expect(result.bytesAfter).toBe(0);
      expect(existsSync(join(dir, `${deadHash}.tar.zst`))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("formatSummary", () => {
  it("formats a readable one-line summary", () => {
    const text = formatSummary({
      exists: true,
      bytesBefore: 723 * 1024 * 1024,
      bytesAfter: 48 * 1024 * 1024,
      keptPinned: 170,
      keptRecent: 210,
      deletedHashes: 11800,
      deletedFiles: 35400,
    });
    expect(text).toContain("723.0 MB -> 48.0 MB");
    expect(text).toContain("170 pinned");
    expect(text).toContain("210 recent");
    expect(text).toContain("deleted 11800 dead hashes");
  });
});
