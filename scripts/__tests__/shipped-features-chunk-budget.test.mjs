import { describe, it, expect } from "vitest";
import { brotliCompressSync, constants } from "node:zlib";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `apps/marketing/src/data/shipped-features.json` is a generated snapshot that
 * `FactorySection.tsx` imports statically, so it is the dominant payload of the
 * `shipped-features-*.js` lazy chunk. The snapshot grows every time a feature
 * ships, and its `size-limit` budget only ever moved after the fact: the
 * 2026-12-16 refresh went 253 B over the then-54 kB budget and failed the
 * `Build` job three times on `automation/shipped-features` (runs 49892171881,
 * 49962761985 and 49970049685) before #12605 raised the budget to 56 kB.
 *
 * `size:check` can only see that after a full install-and-build chain. The
 * snapshot's compressed size does not need a bundler: brotli over the minified
 * JSON lands within 0.3% of what `size-limit` measures for the chunk (54,085 B
 * here against the 54.25 kB CI measured at the failing runs). This test makes
 * the same call in the fast `Test` leg, so a refresh that outgrows the budget
 * goes red in seconds with the budget to raise named, instead of after the
 * whole `Build` chain.
 *
 * The budget is read from `apps/marketing/package.json` rather than repeated
 * here, so there is one number to maintain, not two.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SNAPSHOT = join(ROOT, "apps/marketing/src/data/shipped-features.json");
const BUDGET_ENTRY = "Shipped Features (lazy chunk)";

const UNITS = { B: 1, kB: 1000, KB: 1000, MB: 1000000 };

/** Parses a `size-limit` budget string ("56 kB") into bytes, decimal as size-limit reads it. */
function budgetToBytes(limit) {
  const match = /^([\d.]+)\s*(B|kB|KB|MB)$/.exec(String(limit).trim());
  if (!match) throw new Error(`unparseable size-limit budget: ${JSON.stringify(limit)}`);
  return Number.parseFloat(match[1]) * UNITS[match[2]];
}

/** Brotli size of the JSON as a bundler embeds it: minified, maximum quality. */
function embeddedBrotliSize(path) {
  const minified = JSON.stringify(JSON.parse(readFileSync(path, "utf8")));
  return brotliCompressSync(Buffer.from(minified), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).length;
}

describe("shipped-features snapshot stays inside its chunk budget", () => {
  it("declares the Shipped Features chunk budget in apps/marketing/package.json", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "apps/marketing/package.json"), "utf8"));
    const entry = pkg["size-limit"]?.find((e) => e.name === BUDGET_ENTRY);
    expect(entry, `no size-limit entry named ${JSON.stringify(BUDGET_ENTRY)}`).toBeDefined();
    expect(entry.path).toBe("dist/assets/shipped-features-*.js");
  });

  it("keeps the committed snapshot at or under that budget", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "apps/marketing/package.json"), "utf8"));
    const budget = budgetToBytes(pkg["size-limit"].find((e) => e.name === BUDGET_ENTRY).limit);
    const compressed = embeddedBrotliSize(SNAPSHOT);

    expect(
      compressed,
      `shipped-features.json compresses to ${compressed} B, over the ${budget} B ` +
        `"${BUDGET_ENTRY}" budget in apps/marketing/package.json. The snapshot is ` +
        `generated, so shrink it or raise that budget — size:check in the Build job ` +
        `will fail on this otherwise.`
    ).toBeLessThanOrEqual(budget);
  });
});
