#!/usr/bin/env node
/**
 * Compares the responsive audit's findings (ADR-055) with the budget in
 * e2e/responsive-budget.json. A count above its budget fails; a count below it
 * fails too, so the budget is lowered and only ever shrinks.
 *
 *   node scripts/responsive-check.mjs [outDir] [--stress] [--write]
 *
 * `--stress` reads the RESPONSIVE_DATA=stress run (inflated lists, long names) and its own budget.
 *
 * `--write` rewrites the budget from the current counts (first run, or after a
 * deliberate fix that lowers them).
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const write = args.includes("--write");
const stress = args.includes("--stress");
const outDir =
  args.find((a) => !a.startsWith("--")) ??
  process.env.RESPONSIVE_OUT ??
  (stress ? "/tmp/responsive-audit-stress" : "/tmp/responsive-audit");
const mode = stress ? "stress" : "default";
const budgetPath = new URL("../e2e/responsive-budget.json", import.meta.url);

const rows = readdirSync(outDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(outDir, f), "utf8")));

if (rows.length === 0) {
  console.error(`responsive-check: no captures in ${outDir}. Run pnpm test:responsive first.`);
  process.exit(2);
}

/** Finding type -> how many captures show it, and the first few offenders. */
const TYPES = {
  pageOverflow: (r) => (r.pageOverflowPx > 0 ? [`+${r.pageOverflowPx}px`] : []),
  offscreen: (r) => r.overflowing,
  tapTarget: (r) => r.tapTargets,
  unevenRow: (r) => r.uneven,
  smallText: (r) => r.smallText,
  clippedBox: (r) => r.clippedBox ?? [],
  touching: (r) => r.touching ?? [],
};

const counts = {};
const samples = {};
for (const [type, pick] of Object.entries(TYPES)) {
  const hits = rows.filter((r) => pick(r).length > 0);
  // `touching` counts pairs, so a second pair on an already failing capture still fails.
  counts[type] = type === "touching" ? hits.flatMap(pick).length : hits.length;
  samples[type] = hits.slice(0, 3).map((r) => `${r.route}@${r.width}: ${pick(r)[0]}`);
}

if (write) {
  const all = (() => {
    try {
      return JSON.parse(readFileSync(budgetPath, "utf8"));
    } catch {
      return {};
    }
  })();
  writeFileSync(
    budgetPath,
    `${JSON.stringify({ ...all, [mode]: { captures: rows.length, budget: counts } }, null, 2)}\n`
  );
  process.stdout.write(
    `responsive-check: budget written from ${rows.length} captures ${JSON.stringify(counts)}\n`
  );
  process.exit(0);
}

const { budget } = JSON.parse(readFileSync(budgetPath, "utf8"))[mode];
let failed = false;
for (const [type, count] of Object.entries(counts)) {
  const allowed = budget[type] ?? 0;
  if (count > allowed) {
    failed = true;
    console.error(`FAIL ${type}: ${count} captures, budget ${allowed}`);
    samples[type].forEach((s) => console.error(`   ${s}`));
  } else if (count < allowed) {
    failed = true;
    console.error(
      `LOWER ${type}: ${count} captures, budget ${allowed}. Run with --write to ratchet it down.`
    );
  } else {
    process.stdout.write(`ok   ${type}: ${count}\n`);
  }
}
process.exit(failed ? 1 : 0);
