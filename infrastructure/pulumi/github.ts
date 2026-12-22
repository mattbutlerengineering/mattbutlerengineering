// ── Branch Protection ───────────────────────────────────────────────
// Managed via GitHub UI / gh CLI — the @pulumi/github provider hangs
// on both create and import for BranchProtection resources.
//
// Desired config lives in ./github-branch-protection.json (single source
// of truth shared with scripts/check-live-infra-drift.mjs and
// .github/workflows/infra-drift-audit.yml). No Pulumi resource is created
// here so editing the contract never triggers a replacement.
import branchProtectionContract from "./github-branch-protection.json";

export { branchProtectionContract };
