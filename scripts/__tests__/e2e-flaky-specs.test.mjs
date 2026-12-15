import { describe, it, expect } from "vitest";
import { findFlakySpecs, renderFlakyTable } from "../e2e-flaky-specs.mjs";

const spec = (file, line, title, status, projectName = "chromium") => ({
  title,
  file,
  line,
  tests: [{ projectName, status }],
});

const REPORT = {
  suites: [
    {
      title: "a.spec.ts",
      file: "a.spec.ts",
      specs: [
        spec("a.spec.ts", 10, "clean", "expected"),
        spec("a.spec.ts", 20, "flaky one", "flaky"),
      ],
      suites: [
        {
          title: "nested",
          specs: [
            spec("a.spec.ts", 30, "failed one", "unexpected"),
            spec("a.spec.ts", 40, "flaky nested", "flaky", "mobile"),
          ],
        },
      ],
    },
  ],
};

describe("findFlakySpecs", () => {
  it("returns only tests whose status is flaky, including nested suites", () => {
    expect(findFlakySpecs(REPORT)).toEqual([
      { file: "a.spec.ts", line: 20, title: "flaky one", project: "chromium" },
      { file: "a.spec.ts", line: 40, title: "flaky nested", project: "mobile" },
    ]);
  });

  it("returns [] for a clean run and for malformed input", () => {
    expect(findFlakySpecs({ suites: [{ specs: [spec("a", 1, "t", "expected")] }] })).toEqual([]);
    expect(findFlakySpecs(null)).toEqual([]);
    expect(findFlakySpecs({})).toEqual([]);
  });
});

describe("renderFlakyTable", () => {
  it("renders a markdown table with an escaped title", () => {
    const md = renderFlakyTable([
      { file: "a.spec.ts", line: 2, title: "x | y", project: "chromium" },
    ]);
    expect(md).toContain("| Spec | Line | Title | Project |");
    expect(md).toContain("| a.spec.ts | 2 | x \\| y | chromium |");
  });

  it("escapes backslashes before pipes so a trailing backslash cannot unescape the separator", () => {
    const md = renderFlakyTable([{ file: "a.spec.ts", line: 2, title: "x\\|y", project: "p" }]);
    expect(md).toContain("| x\\\\\\|y |");
  });

  it("renders an empty-state line when nothing was flaky", () => {
    expect(renderFlakyTable([])).toMatch(/No flaky specs/);
  });
});
