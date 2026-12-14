/**
 * Contract for `.claude/agents/implement-queue-worker.md` (#12133).
 *
 * Each case pins a rule a worker run showed to be missing or ambiguous. The
 * file is prompt text, so these check for the rule's key phrase, not wording.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const worker = readFileSync(join(ROOT, ".claude/agents/implement-queue-worker.md"), "utf8");
const frontmatter = worker.split("---")[1] ?? "";
const section = (from, to) => {
  const start = worker.indexOf(from);
  const end = worker.indexOf(to);
  if (start < 0 || end <= start) throw new Error(`worker file lacks "${from}" before "${to}"`);
  return worker.slice(start, end);
};
const gates = section("4. **Run gates**", "5. **Simplify**");

describe("implement-queue-worker frontmatter", () => {
  it("runs in a worktree by default", () => {
    expect(frontmatter).toMatch(/^isolation:\s*worktree\s*$/m);
  });

  it("has a generous turn cap as a runaway guard, not a tight budget", () => {
    const cap = Number(/^maxTurns:\s*(\d+)\s*$/m.exec(frontmatter)?.[1]);
    expect(cap).toBeGreaterThanOrEqual(120);
    expect(cap).toBeLessThanOrEqual(250);
  });
});

describe("implement-queue-worker gates", () => {
  it("defines 'affected' as changed packages plus their dependents", () => {
    expect(gates).toMatch(/"affected" means[^\n]*dependents/i);
    expect(gates).toContain("--filter='...[origin/main]'");
  });

  it("runs lint, typecheck and test through one turbo call that prints only failures", () => {
    expect(gates).toMatch(/turbo run lint typecheck test[^\n]*--output-logs=errors-only/);
  });

  it("runs the scripts suite when a pin test could read the change", () => {
    expect(gates).toMatch(/scripts[^\n]*suite|pnpm --dir [^\n]*scripts test/i);
    expect(gates).toMatch(/pin/i);
  });

  it("names the cross-package pins that failed after push", () => {
    for (const pin of ["service-bootstrap", "rialto-catalog", "component count"]) {
      expect(gates, pin).toContain(pin);
    }
  });

  it("runs the full gate set once per batch, not once per issue", () => {
    expect(gates).toMatch(/once at the batch head|once per batch/i);
  });
});

describe("implement-queue-worker discipline", () => {
  it("never bypasses a hook and reports the exact message", () => {
    expect(worker).toMatch(/never[^\n]*--no-verify/i);
    expect(worker).toContain("SKIP_PUSH_TYPECHECK");
    expect(worker).toMatch(/exact (hook )?message/i);
  });

  it("stops after repeated failure or a long run without a green gate", () => {
    expect(worker).toMatch(/60 tool calls/);
  });

  it("has a self-review checklist built from real review findings", () => {
    const review = section("**Self-review before commit", "6. **Commit**");
    expect(review.length).toBeGreaterThan(200);
    for (const item of ["authorization", "fail closed", "test before code", "no `any`"]) {
      expect(review.toLowerCase(), item).toContain(item.toLowerCase());
    }
  });

  it("reports in a fixed shape the orchestrator can act on", () => {
    const report = section("## Final report", "## Security rules");
    for (const field of ["RED", "not run", "deviations", "migration", "tool calls"]) {
      expect(report.toLowerCase(), field).toContain(field.toLowerCase());
    }
  });

  it("keeps output small: tool flags over pipes, bounded reads", () => {
    expect(worker).toContain("--reporter=dot");
    expect(worker).toMatch(/offset and limit/i);
  });
});
