import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASELINE_PREFIX,
  DEFAULT_DEPTH,
  LOOKUP_DEPTH,
  buildBaselineRefName,
  fetchBaseline,
  parseBaselineRefName,
  parseLsRemote,
  pickBaseline,
  planBaselineSweep,
  publishBaseline,
} from "../visual-baselines.mjs";
import { MIN_AGE_HOURS } from "../visual-diff-refs.mjs";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);

describe("baseline ref names", () => {
  it("names one ref per suite and main commit", () => {
    expect(buildBaselineRefName({ suite: "rialto-web", sha: SHA_A })).toBe(
      `${BASELINE_PREFIX}/rialto-web/${SHA_A}`
    );
  });

  it("uses a prefix distinct from the visual-diffs namespace", () => {
    expect(BASELINE_PREFIX).toBe("visual-baselines");
  });

  it("rejects a suite that is not one lowercase path segment", () => {
    expect(() => buildBaselineRefName({ suite: "Rialto/Web", sha: SHA_A })).toThrow(/suite/);
  });

  it("rejects anything but a full 40-hex sha", () => {
    expect(() => buildBaselineRefName({ suite: "rialto-web", sha: "abc123" })).toThrow(/sha/);
  });

  it("round-trips through parseBaselineRefName", () => {
    const name = buildBaselineRefName({ suite: "marketing", sha: SHA_B });
    expect(parseBaselineRefName(name)).toEqual({ suite: "marketing", sha: SHA_B });
  });

  it("returns null for refs outside the namespace", () => {
    expect(parseBaselineRefName(`visual-diffs/pr-1/rialto-web/run-1-attempt-1`)).toBeNull();
    expect(parseBaselineRefName("main")).toBeNull();
  });
});

describe("parseLsRemote", () => {
  it("strips refs/heads/ and drops lines that are not baseline refs", () => {
    const output = [
      `${SHA_C}\trefs/heads/${BASELINE_PREFIX}/rialto-web/${SHA_A}`,
      `${SHA_C}\trefs/heads/main`,
      "",
    ].join("\n");
    expect(parseLsRemote(output)).toEqual([`${BASELINE_PREFIX}/rialto-web/${SHA_A}`]);
  });
});

describe("pickBaseline", () => {
  const refNames = [
    buildBaselineRefName({ suite: "rialto-web", sha: SHA_B }),
    buildBaselineRefName({ suite: "marketing", sha: SHA_A }),
  ];

  it("picks the nearest ancestor that has a baseline for the suite", () => {
    expect(
      pickBaseline({ suite: "rialto-web", ancestors: [SHA_A, SHA_B, SHA_C], refNames })
    ).toEqual({
      sha: SHA_B,
      refName: refNames[0],
      distance: 1,
    });
  });

  it("ignores another suite's baseline at a nearer ancestor", () => {
    expect(pickBaseline({ suite: "rialto-web", ancestors: [SHA_A, SHA_B], refNames }).sha).toBe(
      SHA_B
    );
  });

  it("returns null when no ancestor has one", () => {
    expect(pickBaseline({ suite: "hospitality", ancestors: [SHA_A, SHA_B], refNames })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// planBaselineSweep — retention for refs/heads/visual-baselines/**. #9703.
// Mirrors planRefSweep's shape ({toDelete, retained}), grouped per suite
// instead of per PR: a baseline ref carries no PR, only a suite and a main
// sha (see buildBaselineRefName).
// ---------------------------------------------------------------------------

const BASELINE_NOW = new Date("2026-08-25T12:00:00Z");
const baselineHoursAgo = (h) => new Date(BASELINE_NOW.getTime() - h * 3_600_000).toISOString();

/** A 40-hex sha built from an integer, so a block of refs gets distinct shas. */
const shaFor = (n) => String(n).padStart(40, "0");

function baselineRef({ suite = "rialto-web", ageHours, sha }) {
  return {
    name: buildBaselineRefName({ suite, sha: sha ?? shaFor(ageHours + 1) }),
    committedAt: baselineHoursAgo(ageHours),
  };
}

const baselineNames = (list) => list.map((r) => r.name);

describe("planBaselineSweep", () => {
  it("is built from DEFAULT_DEPTH (default keep) and MIN_AGE_HOURS (default minAgeHours)", () => {
    // Sanity on the two defaults this test file otherwise hard-codes.
    expect(DEFAULT_DEPTH).toBe(50);
    expect(MIN_AGE_HOURS).toBe(24);
  });

  it("groups suites independently: 60 rialto-web + 10 marketing deletes exactly the 10 oldest rialto-web refs", () => {
    const rialtoWeb = Array.from({ length: 60 }, (_, i) =>
      baselineRef({ suite: "rialto-web", ageHours: 100 + i, sha: shaFor(i) })
    );
    const marketing = Array.from({ length: 10 }, (_, i) =>
      baselineRef({ suite: "marketing", ageHours: 100 + i, sha: shaFor(1000 + i) })
    );
    const plan = planBaselineSweep({ refs: [...rialtoWeb, ...marketing], now: BASELINE_NOW });

    // The 10 oldest of the 60 rialto-web refs are indices 50..59 (ages 150..159).
    const expectedDeleted = rialtoWeb.slice(50).map((r) => r.name);
    expect(baselineNames(plan.toDelete).sort()).toEqual(expectedDeleted.sort());
    // None of marketing's 10 refs are touched — its own group never exceeds `keep`.
    for (const ref of marketing) {
      expect(baselineNames(plan.toDelete)).not.toContain(ref.name);
    }
  });

  it("NEVER deletes a ref younger than MIN_AGE_HOURS, even past position `keep`", () => {
    const old = Array.from({ length: 55 }, (_, i) =>
      baselineRef({ suite: "rialto-web", ageHours: 100 + i, sha: shaFor(i) })
    );
    const young = baselineRef({ suite: "rialto-web", ageHours: 1, sha: shaFor(9999) });
    const plan = planBaselineSweep({ refs: [...old, young], now: BASELINE_NOW });

    expect(baselineNames(plan.toDelete)).not.toContain(young.name);
    expect(plan.retained.find((r) => r.name === young.name)?.reason).toBe("too-recent");
  });

  it("NEVER deletes a ref whose date is unreadable, even past position `keep`", () => {
    const old = Array.from({ length: 55 }, (_, i) =>
      baselineRef({ suite: "rialto-web", ageHours: 100 + i, sha: shaFor(i) })
    );
    const undated = {
      name: buildBaselineRefName({ suite: "rialto-web", sha: shaFor(9998) }),
      committedAt: null,
    };
    const plan = planBaselineSweep({ refs: [...old, undated], now: BASELINE_NOW });

    expect(baselineNames(plan.toDelete)).not.toContain(undated.name);
    expect(plan.retained.find((r) => r.name === undated.name)?.reason).toBe("undated");
  });

  it("ignores refs that do not parse as baseline refs — never deletes them", () => {
    const refs = [
      { name: "main", committedAt: baselineHoursAgo(9000) },
      { name: "visual-diffs/pr-1/rialto-web/run-1-attempt-1", committedAt: baselineHoursAgo(9000) },
    ];
    const plan = planBaselineSweep({ refs, now: BASELINE_NOW });
    expect(plan.toDelete).toEqual([]);
    expect(plan.retained.map((r) => r.reason)).toEqual(["unparsable", "unparsable"]);
  });

  it("honors an explicit keep override", () => {
    const refs = Array.from({ length: 5 }, (_, i) =>
      baselineRef({ suite: "rialto-web", ageHours: 100 + i, sha: shaFor(i) })
    );
    const plan = planBaselineSweep({ refs, now: BASELINE_NOW, keep: 2 });
    expect(plan.toDelete).toHaveLength(3);
  });
});

describe("workflows that fetch a baseline", () => {
  it.each([
    "apps-visual.yml",
    "rialto-visual.yml",
    "rialto-web-e2e.yml",
    "visual-noise-floor.yml",
    "rialto-visual-noise-floor.yml",
  ])("%s fetches main at least as deep as the lookup", (file) => {
    const yml = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8");
    const depths = [...yml.matchAll(/--depth=(\d+) origin main:/g)].map((m) => Number(m[1]));
    expect(depths.length).toBeGreaterThan(0);
    expect(Math.min(...depths)).toBeGreaterThanOrEqual(LOOKUP_DEPTH);
  });
});

describe("publishBaseline + fetchBaseline round trip", () => {
  let root;
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "visual-baselines-test-"));
    git(root, "init", "-q", "--bare", "remote.git");
    git(root, "init", "-q", "-b", "main", "work");
    const work = join(root, "work");
    git(work, "config", "user.email", "t@example.com");
    git(work, "config", "user.name", "t");
    git(work, "remote", "add", "origin", join(root, "remote.git"));
    writeFileSync(join(work, "f.txt"), "1");
    git(work, "add", ".");
    git(work, "commit", "-qm", "one");
    git(work, "push", "-q", "origin", "main");
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("publishes the PNGs of a main commit and plants them into a PR checkout's folder", () => {
    const work = join(root, "work");
    const mainSha = git(work, "rev-parse", "HEAD");
    const shots = join(root, "shots");
    mkdirSync(shots);
    writeFileSync(join(shots, "button.png"), "png-1");
    writeFileSync(join(shots, "card.png"), "png-2");
    writeFileSync(join(shots, "notes.txt"), "ignored");

    const published = publishBaseline({ dir: shots, suite: "rialto-web", sha: mainSha, cwd: work });
    expect(published.refName).toBe(buildBaselineRefName({ suite: "rialto-web", sha: mainSha }));
    expect(published.count).toBe(2);
    expect(git(work, "status", "--porcelain")).toBe("");

    // A later main commit with no baseline of its own: the PR still finds the older one.
    writeFileSync(join(work, "f.txt"), "2");
    git(work, "commit", "-qam", "two");
    git(work, "push", "-q", "origin", "main");

    const target = join(root, "target");
    mkdirSync(target);
    writeFileSync(join(target, "card.png"), "stale");
    writeFileSync(join(target, "pr-added.png"), "new-in-pr");
    const fetched = fetchBaseline({
      dir: target,
      suite: "rialto-web",
      base: "origin/main",
      cwd: work,
    });

    expect(fetched).toMatchObject({ sha: mainSha, distance: 1, count: 2 });
    // Baseline files replace same-named local ones; a snapshot the PR itself
    // adds has no baseline yet and must survive, or its new test goes red.
    expect(readdirSync(target).sort()).toEqual(["button.png", "card.png", "pr-added.png"]);
    expect(readFileSync(join(target, "pr-added.png"), "utf8")).toBe("new-in-pr");
    expect(readFileSync(join(target, "card.png"), "utf8")).toBe("png-2");
  });

  it("throws when no ancestor has a baseline, and the CLI exits non-zero", () => {
    const work = join(root, "work");
    git(work, "fetch", "-q", "origin");
    const target = join(root, "target");

    expect(() =>
      fetchBaseline({ dir: target, suite: "rialto-web", base: "origin/main", cwd: work })
    ).toThrow(/no published baseline for rialto-web/);

    const script = fileURLToPath(new URL("../visual-baselines.mjs", import.meta.url));
    const cli = spawnSync("node", [script, "fetch", "--suite", "rialto-web", "--dir", target], {
      cwd: work,
      encoding: "utf8",
    });
    expect(cli.status).toBe(1);
    expect(cli.stderr).toMatch(/no published baseline for rialto-web/);
  });

  it("creates the snapshot folder when the checkout has none", () => {
    const work = join(root, "work");
    const shots = join(root, "shots");
    mkdirSync(shots);
    writeFileSync(join(shots, "button.png"), "png-1");
    publishBaseline({
      dir: shots,
      suite: "rialto-web",
      sha: git(work, "rev-parse", "HEAD"),
      cwd: work,
    });
    git(work, "fetch", "-q", "origin");

    const target = join(root, "missing", "screenshots");
    fetchBaseline({ dir: target, suite: "rialto-web", base: "origin/main", cwd: work });

    expect(readdirSync(target)).toEqual(["button.png"]);
  });

  it("refuses to publish an empty folder", () => {
    const work = join(root, "work");
    const empty = join(root, "empty");
    mkdirSync(empty);
    expect(() =>
      publishBaseline({
        dir: empty,
        suite: "rialto-web",
        sha: git(work, "rev-parse", "HEAD"),
        cwd: work,
      })
    ).toThrow(/no PNG/);
  });
});
