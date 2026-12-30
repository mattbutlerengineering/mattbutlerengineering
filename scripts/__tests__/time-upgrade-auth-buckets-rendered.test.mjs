import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Guards #15xxx: TimeUpgradePilotReport summed every
// TimeUpgradeAuthorizationCounts bucket into its "is this report empty"
// check, but only ever rendered two of the four buckets, so `consumed` and
// `expired` (the feature's actual success/failure counts) were silently
// dropped from the operator's dashboard. A bucket that is only ever summed,
// never rendered, is the same defect recurring with a new field name.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TYPE_FILE = join(ROOT, "packages/types/src/time-upgrade.ts");
const COMPONENT_FILE = join(
  ROOT,
  "apps/hospitality/src/components/dashboard/TimeUpgradePilotReport.tsx"
);

function authorizationBucketKeys() {
  const source = readFileSync(TYPE_FILE, "utf8");
  const match = source.match(/export interface TimeUpgradeAuthorizationCounts \{([^}]*)\}/);
  if (!match) {
    throw new Error("TimeUpgradeAuthorizationCounts interface not found in time-upgrade.ts");
  }
  return [...match[1].matchAll(/^\s*(\w+):\s*number;/gm)].map(([, key]) => key);
}

describe("TimeUpgradePilotReport renders every authorization bucket", () => {
  it("references each TimeUpgradeAuthorizationCounts field at least twice (summed and rendered)", () => {
    const keys = authorizationBucketKeys();
    expect(keys).toEqual(["active", "consumed", "withdrawn", "expired"]);

    const component = readFileSync(COMPONENT_FILE, "utf8");
    for (const key of keys) {
      const needle = `authorizations.${key}`;
      const occurrences = component.split(needle).length - 1;
      expect(
        occurrences,
        `expected "${needle}" to appear at least twice in TimeUpgradePilotReport.tsx ` +
          `(once in the totals sum, once in a rendered row); found ${occurrences}`
      ).toBeGreaterThanOrEqual(2);
    }
  });
});
