import { readFileSync } from "node:fs";

const TIERS = ["trivial", "standard", "sensitive", "critical"];
const policy = JSON.parse(readFileSync(new URL("../../risk-config.json", import.meta.url), "utf8"));

if (
  Object.keys(policy).length !== TIERS.length ||
  TIERS.some((tier) => !["automated", "human-review"].includes(policy[tier]))
) {
  throw new Error("Invalid risk review policy");
}

export const automationBlockedTierLabels = TIERS.filter(
  (tier) => policy[tier] === "human-review"
).map((tier) => `tier:${tier}`);
