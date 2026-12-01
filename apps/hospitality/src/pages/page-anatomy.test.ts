import { describe, it, expect } from "vitest";
import allowlist from "../design-consistency-allowlist.json" with { type: "json" };
import { scanAnatomy } from "../style-scan.js";

/**
 * ADR-049: a dashboard page is `PageHeader` plus a body. Actions sit in `PageHeader`'s `aside`
 * (no wrapper header div), the layout owns page padding, loading is a Skeleton (no spinner), and
 * overlays are rialto `Dialog`/`ConfirmDialog`/`Drawer` (no hand-built `role="dialog"`).
 * Debt is listed in `design-consistency-allowlist.json`; entries only shrink.
 */
const RULES = [
  "wrapped-page-header",
  "page-root-padding",
  "custom-spinner",
  "hand-built-dialog",
] as const;

const allowed = allowlist as Record<string, Record<string, string>>;
const offenders = scanAnatomy();

describe("ADR-049 page anatomy", () => {
  it.each(RULES)("%s: no file outside the allowlist breaks the rule", (rule) => {
    const fresh = offenders
      .filter((o) => o.rule === rule && !(o.file in (allowed[rule] ?? {})))
      .map((o) => `${o.file}:${o.line}`);
    expect(fresh).toEqual([]);
  });

  it.each(RULES)("%s: every allowlist entry still offends", (rule) => {
    const stale = Object.keys(allowed[rule] ?? {}).filter(
      (file) => !offenders.some((o) => o.rule === rule && o.file === file)
    );
    expect(stale).toEqual([]);
  });
});
