/**
 * Pins the ADR-082 rule: a CI fix names its root cause and adds a guard.
 */
import { describe, it, expect } from "vitest";
import {
  closingIssueNumbers,
  evaluateCiRootCause,
  readCiRootCause,
} from "../lib/ci-root-cause-evidence.mjs";

const GUARD = "scripts/__tests__/check-kb.test.mjs";
const CAUSE = "ci-root-cause: two PRs made the same page edit and squash dropped it";
const body = (...lines) => ["## Summary", "", ...lines].join("\n");
const facts = (over = {}) => ({
  title: "fix(ci): unbreak main",
  labels: [],
  linkedIssueLabels: [],
  body: body(CAUSE, `ci-guard: ${GUARD}`),
  presentFiles: [GUARD],
  ...over,
});

describe("evaluateCiRootCause: which PRs it binds", () => {
  it.each(["fix(ci): x", "fix(ci)!: x", "ci-fix: x", "ci-fix(e2e): x"])("binds %s", (title) => {
    expect(evaluateCiRootCause(facts({ title, body: "" })).applies).toBe(true);
  });

  it("binds a PR labelled ci-fix, or closing a ci-fix issue", () => {
    const plain = { title: "fix(hospitality): x", body: "" };
    expect(evaluateCiRootCause(facts({ ...plain, labels: ["ci-fix"] })).applies).toBe(true);
    expect(evaluateCiRootCause(facts({ ...plain, linkedIssueLabels: ["ci-fix"] })).applies).toBe(
      true
    );
  });

  it.each(["feat: add a page", "ci: run actionlint on every PR", "fix(cli): x", "docs: ci-fix"])(
    "ignores %s",
    (title) => {
      expect(evaluateCiRootCause(facts({ title, body: "" }))).toMatchObject({
        applies: false,
        ok: true,
      });
    }
  );

  it("exempts a revert even when labelled ci-fix", () => {
    const d = evaluateCiRootCause(
      facts({ title: "revert: #1 (fixes broken main)", labels: ["ci-fix"], body: "" })
    );
    expect(d).toMatchObject({ applies: false, ok: true });
  });
});

describe("evaluateCiRootCause: what it requires", () => {
  it("passes with a cause and a guard changed in the PR", () => {
    expect(evaluateCiRootCause(facts())).toMatchObject({ applies: true, ok: true });
  });

  it("accepts a backticked guard path", () => {
    expect(evaluateCiRootCause(facts({ body: body(CAUSE, `ci-guard: \`${GUARD}\``) })).ok).toBe(
      true
    );
  });

  it.each(["external", "judgment"])("accepts no guard for a %s cause with a reason", (kind) => {
    const d = evaluateCiRootCause(
      facts({ body: body(CAUSE, `ci-guard: none - ${kind}: GitHub dropped the webhook`) })
    );
    expect(d.ok).toBe(true);
  });

  it.each([
    ["no cause", body(`ci-guard: ${GUARD}`), /ci-root-cause/],
    [
      "placeholder cause",
      body("ci-root-cause: <one sentence>", `ci-guard: ${GUARD}`),
      /root-cause/,
    ],
    ["no guard", body(CAUSE), /ci-guard/],
    ["none without a kind", body(CAUSE, "ci-guard: none - flaky"), /external\|judgment/],
    ["none without a reason", body(CAUSE, "ci-guard: none - external:"), /external\|judgment/],
    ["lines hidden in a comment", body("<!--", CAUSE, `ci-guard: ${GUARD}`, "-->"), /root-cause/],
  ])("refuses %s", (_name, text, reason) => {
    const d = evaluateCiRootCause(facts({ body: text }));
    expect(d.ok).toBe(false);
    expect(d.reason).toMatch(reason);
  });

  it("refuses a guard the PR does not change", () => {
    const d = evaluateCiRootCause(facts({ presentFiles: ["services/x.ts"] }));
    expect(d.ok).toBe(false);
    expect(d.reason).toContain(GUARD);
  });

  it("refuses prose as a guard", () => {
    const d = evaluateCiRootCause(
      facts({ body: body(CAUSE, "ci-guard: docs/x.md"), presentFiles: ["docs/x.md"] })
    );
    expect(d.ok).toBe(false);
    expect(d.reason).toMatch(/prose/);
  });
});

describe("closingIssueNumbers", () => {
  it("reads closing keywords and ignores plain references and comments", () => {
    const text = "Closes #1, fixes #2\nResolved #3\nRefs #4\n<!-- Closes #5 -->";
    expect(closingIssueNumbers(text)).toEqual([1, 2, 3]);
  });

  it("returns nothing for an empty body", () => {
    expect(closingIssueNumbers(null)).toEqual([]);
  });
});

describe("readCiRootCause", () => {
  const deps = (over = {}) => ({
    fetchIssueLabels: () => ["ci-fix"],
    fetchPresentFiles: () => [],
    ...over,
  });

  it("takes linked issue labels from the closing references", () => {
    const pr = { title: "fix: x", labels: [], body: "Closes #7" };
    expect(readCiRootCause(pr, "1", deps())).toMatchObject({ applies: true, ok: false });
  });

  it("does not list files for a PR the rule does not bind", () => {
    const boom = () => {
      throw new Error("must not fetch");
    };
    const pr = { title: "feat: x", labels: [], body: "" };
    expect(readCiRootCause(pr, "1", deps({ fetchPresentFiles: boom })).applies).toBe(false);
  });
});

describe("closing references and lookups", () => {
  const repo = "mattbutlerengineering/mattbutlerengineering";

  it.each([`Closes ${repo}#7`, `Fixes https://github.com/${repo}/issues/7`, "closes: #7"])(
    "reads %s",
    (text) => {
      expect(closingIssueNumbers(text)).toEqual([7]);
    }
  );

  it("ignores another repository's issue", () => {
    expect(closingIssueNumbers("Closes vitest-dev/vitest#7")).toEqual([]);
    expect(closingIssueNumbers("Fixes https://github.com/a/b/issues/7")).toEqual([]);
  });

  const fail = (message) => () => {
    throw new Error(message);
  };

  it("treats a missing issue as unlabelled", () => {
    const pr = { title: "feat: x", labels: [], body: "fixes #999999" };
    const deps = { fetchIssueLabels: fail("gh: Not Found (HTTP 404)") };
    expect(readCiRootCause(pr, "1", deps).applies).toBe(false);
  });

  it("fails closed on any other lookup error", () => {
    const pr = { title: "feat: x", labels: [], body: "fixes #1" };
    const deps = { fetchIssueLabels: fail("HTTP 502") };
    expect(() => readCiRootCause(pr, "1", deps)).toThrow("502");
  });

  it("looks nothing up for a revert", () => {
    const pr = { title: "revert: #1", labels: [], body: "fixes #1" };
    const deps = { fetchIssueLabels: fail("must not fetch") };
    expect(readCiRootCause(pr, "1", deps).applies).toBe(false);
  });
});

describe("unclosed comments", () => {
  it("hides everything after an unclosed comment, as GitHub does", () => {
    expect(closingIssueNumbers("Closes #1\n<!-- note\nCloses #2")).toEqual([1]);
    const d = evaluateCiRootCause(facts({ body: body("<!--", CAUSE, `ci-guard: ${GUARD}`) }));
    expect(d.ok).toBe(false);
  });
});
