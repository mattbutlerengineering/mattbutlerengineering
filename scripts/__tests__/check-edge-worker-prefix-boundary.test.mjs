/**
 * Guard for the edge worker's prefix-matching shape:
 *
 *   pathname.startsWith(prefix)
 *
 * A bare prefix check like this treats `/dashboards` as inside `/dashboard`,
 * and a route table prefix like `/api` as covering `/apiary`. Two separate
 * merged PRs fixed this exact defect in two different worker files —
 * `url.pathname.startsWith("/dashboard")` wrongly matching `/dashboards` in
 * `edge-router.js` (#13329), and `pathname.startsWith(rule.pattern)` wrongly
 * matching `/apiary` as `/api` in `rate-limiter.js` (#13334) — and neither
 * added a guard against a third occurrence.
 *
 * The fix in both cases paired the `.startsWith(...)` call with either an
 * exact `pathname === ...` check, or a literal/template argument that itself
 * ends in `/` (so the match can never land mid-segment). This check flags any
 * `pathname`-receiver `.startsWith(...)` call in `infrastructure/worker` that
 * has neither.
 */

import { describe, it, expect } from "vitest";
import { scanContent, findPrefixBoundaryFindings } from "../check-edge-worker-prefix-boundary.mjs";

describe("scanContent", () => {
  it("flags a bare pathname.startsWith on a literal with no trailing slash", () => {
    const text = 'if (url.pathname.startsWith("/dashboard")) {\n  foo();\n}\n';

    const findings = scanContent(text);

    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(1);
    expect(findings[0].message).toContain('startsWith("/dashboard")');
  });

  it("flags a bare pathname.startsWith on a dynamic pattern with no exact-match sibling", () => {
    const text =
      "function findRateLimit(pathname) {\n" +
      "  return RULES.find((rule) => pathname.startsWith(rule.pattern)) || null;\n" +
      "}\n";

    const findings = scanContent(text);

    expect(findings).toHaveLength(1);
    expect(findings[0].line).toBe(2);
  });

  it("does not flag a literal argument that itself ends in /", () => {
    const text = 'if (lower === "/hospitality" || lower.startsWith("/hospitality/")) {\n';

    expect(scanContent(text)).toHaveLength(0);
  });

  it("does not flag a template-literal argument that ends in /, with no === needed", () => {
    const text = "const ok = pathname === p || pathname.startsWith(`${p}/`);\n";

    expect(scanContent(text)).toHaveLength(0);
  });

  it("does not flag a dynamic argument paired with an exact === check on the same line", () => {
    const text = "return pathname === bare || pathname.startsWith(pattern);\n";

    expect(scanContent(text)).toHaveLength(0);
  });

  it("does not flag .startsWith on a receiver that is not a pathname", () => {
    const text = 'if (url.hostname.startsWith("www.")) {\n';

    expect(scanContent(text)).toHaveLength(0);
  });

  it("ignores a commented-out example", () => {
    const text = '// url.pathname.startsWith("/dashboard") is the shape to avoid\n';

    expect(scanContent(text)).toHaveLength(0);
  });
});

describe("findPrefixBoundaryFindings", () => {
  it("returns zero findings for the real infrastructure/worker sources", () => {
    const { findings } = findPrefixBoundaryFindings();

    expect(findings).toEqual([]);
  });
});
