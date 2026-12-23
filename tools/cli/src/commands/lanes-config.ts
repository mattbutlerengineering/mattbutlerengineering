export type AgentKind = "agy" | "claude" | "codex";

export type LaneId =
  | "lane-hospitality"
  | "lane-services"
  | "lane-design-apps"
  | "lane-testing"
  | "lane-infra"
  | "lane-process";

export interface LaneDefinition {
  id: LaneId;
  shortName: string;
  label: string;
  mission: string;
  writeZone: readonly string[];
  writeZoneExclusions: readonly string[];
  guardrails: readonly string[];
  startChecks: readonly string[];
}

export const AGENT_KIND_ARGS: Record<AgentKind, readonly string[]> = {
  agy: ["--dangerously-skip-permissions"],
  claude: ["--dangerously-skip-permissions"],
  codex: ["--dangerously-bypass-approvals-and-sandbox"],
};

export const SHARED_FILE_EMBARGO: readonly string[] = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "turbo.json",
  "tsconfig*.json",
  "AGENTS.md",
  "CLAUDE.md",
  "PRODUCT.md",
  "packages/types/**",
  "packages/api-client/**",
];

const TESTING_SCRIPT_PATTERNS: readonly string[] = [
  "scripts/e2e-*.mjs",
  "scripts/visual-*.mjs",
  "scripts/load-test*.mjs",
  "scripts/check-test-hygiene.mjs",
  "scripts/check-coverage-ratchet.mjs",
  "scripts/check-orphaned-tests.mjs",
  "scripts/coverage-ratchet-waivers.json",
  "scripts/visual-regression-allowlist.json",
  "scripts/__tests__/e2e*.test.mjs",
  "scripts/__tests__/visual*.test.mjs",
  "scripts/__tests__/load-test*.test.mjs",
  "scripts/__tests__/check-test-hygiene*.test.mjs",
  "scripts/__tests__/check-coverage-ratchet*.test.mjs",
  "scripts/__tests__/check-orphaned-tests*.test.mjs",
];

const INFRA_SCRIPT_PATTERNS: readonly string[] = [
  "scripts/diagnose-do-deployment.mjs",
  "scripts/check-dockerfile-*.mjs",
  "scripts/check-dockerfile-*.js",
  "scripts/check-pulumi-*.mjs",
  "scripts/check-deploy-*.mjs",
  "scripts/check-security-headers.mjs",
  "scripts/wait-for-deploy-propagation.mjs",
  "scripts/__tests__/diagnose-do-deployment*.test.mjs",
  "scripts/__tests__/check-dockerfile-*.test.mjs",
  "scripts/__tests__/check-pulumi-*.test.mjs",
  "scripts/__tests__/check-deploy-*.test.mjs",
  "scripts/__tests__/check-security-headers*.test.mjs",
  "scripts/__tests__/wait-for-deploy-propagation*.test.mjs",
];

export const LANES: readonly LaneDefinition[] = [
  {
    id: "lane-hospitality",
    shortName: "hospitality",
    label: "Lane 1: Hospitality",
    mission:
      "Venue-operator and guest flows in apps/hospitality: duplicate-submission guards, accessibility, error states, and reliability fixes.",
    writeZone: ["apps/hospitality/**", "packages/hospitality-sidenav/**"],
    writeZoneExclusions: ["apps/hospitality/e2e/**"],
    guardrails: [
      "Keep changes focused on real venue-operator or guest-facing defects with failing-first tests.",
      "Do not edit E2E specs under apps/hospitality/e2e/** (owned by lane-testing).",
    ],
    startChecks: [
      "gh issue list --state open --label ready --limit 30",
      "gh pr list --state open --limit 20",
    ],
  },
  {
    id: "lane-services",
    shortName: "services",
    label: "Lane 2: Services",
    mission:
      "Backend correctness, deposit/cancellation safety, RLS, and domain invariants across services and domain packages.",
    writeZone: [
      "services/reservations/**",
      "services/users/**",
      "services/agent/**",
      "packages/availability/**",
      "packages/cancellation-policy/**",
      "packages/agent-core/**",
      "packages/database/**",
      "packages/service-bootstrap/**",
    ],
    writeZoneExclusions: ["services/*/Dockerfile*"],
    guardrails: [
      "Rotate beyond services/reservations into packages/availability, packages/cancellation-policy, services/users, and services/agent.",
      "Never edit Dockerfiles under services/*/Dockerfile* (owned by lane-infra).",
    ],
    startChecks: [
      "gh issue list --state open --label ready --limit 30",
      "gh pr list --state open --limit 20",
    ],
  },
  {
    id: "lane-design-apps",
    shortName: "design-apps",
    label: "Lane 3: Design & Apps",
    mission:
      "Design-system accessibility, token correctness, and UX polish across packages/rialto, apps/marketing, apps/gen, apps/rialto-web, and apps/shell.",
    writeZone: [
      "packages/rialto/**",
      "packages/rialto-catalog/**",
      "packages/rialto-plugin/**",
      "packages/site-nav/**",
      "apps/marketing/**",
      "apps/gen/**",
      "apps/rialto-web/**",
      "apps/shell/**",
    ],
    writeZoneExclusions: ["apps/marketing/e2e/**", "apps/gen/e2e/**", "apps/rialto-web/e2e/**"],
    guardrails: [
      "Require an active app call-site before adding new packages/rialto props.",
      "Cap and rotate work across apps/gen, apps/marketing, and apps/rialto-web.",
      "Do not edit E2E specs under apps/*/e2e/** (owned by lane-testing).",
    ],
    startChecks: [
      "gh issue list --state open --label ready --limit 30",
      "gh pr list --state open --limit 20",
    ],
  },
  {
    id: "lane-testing",
    shortName: "testing",
    label: "Lane 4: Testing & E2E",
    mission:
      "E2E stability, spec-selection precision, flaky-test burn-down, coverage ratchets, and visual regression hygiene.",
    writeZone: [
      "apps/hospitality/e2e/**",
      "apps/marketing/e2e/**",
      "apps/gen/e2e/**",
      "apps/rialto-web/e2e/**",
      "tests/**",
      "packages/ui-quality-capture/**",
      "tools/mutation-testing/**",
      ...TESTING_SCRIPT_PATTERNS,
    ],
    writeZoneExclusions: [],
    guardrails: [
      "Include scripts/e2e-flaky-specs.mjs, scripts/coverage-ratchet-waivers.json, and scripts/visual-regression-allowlist.json burn-down.",
      "Keep scripts/__tests__ tests for e2e/visual/load-test/test-hygiene/coverage-ratchet/orphaned-tests in sync with script edits.",
    ],
    startChecks: [
      "gh issue list --state open --label ready --limit 30",
      "node scripts/e2e-flaky-specs.mjs --help || true",
    ],
  },
  {
    id: "lane-infra",
    shortName: "infra",
    label: "Lane 5: Infrastructure",
    mission:
      "Deploy safety, Pulumi/migration hygiene, Dockerfiles, edge router reliability, Sentry, and observability.",
    writeZone: [
      "infrastructure/**",
      "services/*/Dockerfile*",
      "packages/sentry/**",
      "packages/observability/**",
      ...INFRA_SCRIPT_PATTERNS,
    ],
    writeZoneExclusions: [],
    guardrails: [
      "Include infrastructure/pulumi, infrastructure/migrate, Dockerfiles, and packages/observability in sweeps.",
      "Use low-entropy synthetic fixtures in packages/sentry tests so Gitleaks stays green.",
      "Never run destructive prod Pulumi commands or alter secrets/billing.",
    ],
    startChecks: [
      "gh issue list --state open --label ready --limit 30",
      "gh pr list --state open --limit 20",
    ],
  },
  {
    id: "lane-process",
    shortName: "process",
    label: "Lane 6: Process & CI",
    mission:
      "CI speed (<15m p90 ADR-036), GitHub Actions reliability, mbe CLI, ACMM maturity gaps, hooks/skills accuracy, and instruction-rot cleanup.",
    writeZone: [
      ".github/workflows/**",
      ".claude/**",
      "tools/cli/**",
      "tools/factory/**",
      "tools/route-contract/**",
      "plugins/**",
      "docs/**",
      "packages/gh-client/**",
      "scripts/**",
    ],
    writeZoneExclusions: [
      ".github/factory.json",
      "docs/factory/**",
      ...TESTING_SCRIPT_PATTERNS,
      ...INFRA_SCRIPT_PATTERNS,
    ],
    guardrails: [
      "Check gh run list --workflow ci.yml job durations (<15m p90 ADR-036) and deduplicate against open automated/external PRs.",
      "Never edit .github/factory.json, docs/factory/**, or live RemoteTriggers directly.",
      "Workflow edits must pass actionlint and pnpm check:ci-gate-coverage.",
    ],
    startChecks: [
      "gh run list --workflow ci.yml --event pull_request --limit 15",
      "node plugins/acmm/scripts/audit.js",
      "pnpm check:gotcha-staleness",
    ],
  },
];

function matchGlob(text: string, pattern: string): boolean {
  const memo = new Map<string, boolean>();
  const match = (ti: number, pi: number): boolean => {
    const key = `${ti}:${pi}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let result: boolean;
    if (pi === pattern.length) {
      result = ti === text.length;
    } else if (pattern.startsWith("**/", pi)) {
      result =
        match(ti, pi + 3) ||
        (ti < text.length && (text[ti] === "/" ? match(ti + 1, pi + 3) : match(ti + 1, pi)));
    } else if (pattern.startsWith("**", pi)) {
      result = match(ti, pi + 2) || (ti < text.length && match(ti + 1, pi));
    } else if (pattern[pi] === "*") {
      result = match(ti, pi + 1) || (ti < text.length && text[ti] !== "/" && match(ti + 1, pi));
    } else if (pattern[pi] === "?") {
      result = ti < text.length && text[ti] !== "/" && match(ti + 1, pi + 1);
    } else {
      result = ti < text.length && text[ti] === pattern[pi] && match(ti + 1, pi + 1);
    }

    memo.set(key, result);
    return result;
  };
  return match(0, 0);
}

function matchesAny(filePath: string, patterns: readonly string[]): boolean {
  const normalized = filePath.replace(/^\.\//, "");
  return patterns.some((pattern) => matchGlob(normalized, pattern));
}

export function ownerLanesForPath(filePath: string): LaneId[] {
  if (matchesAny(filePath, SHARED_FILE_EMBARGO)) return [];
  return LANES.filter(
    (lane) =>
      matchesAny(filePath, lane.writeZone) && !matchesAny(filePath, lane.writeZoneExclusions)
  ).map((lane) => lane.id);
}

export function resolveSelectedLanes(lanesCsv?: string): LaneDefinition[] {
  if (!lanesCsv || lanesCsv.trim() === "") return [...LANES];
  const tokens = lanesCsv
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
  const selectedIds = new Set<LaneId>();
  const unknown: string[] = [];

  for (const token of tokens) {
    const match = LANES.find((lane) => lane.id === token || lane.shortName === token);
    if (!match) {
      unknown.push(token);
      continue;
    }
    selectedIds.add(match.id);
  }

  if (unknown.length > 0) {
    const valid = LANES.map((lane) => lane.shortName).join(", ");
    throw new Error(`Unknown lane(s): ${unknown.join(", ")}. Expected any of: ${valid}`);
  }

  return LANES.filter((lane) => selectedIds.has(lane.id));
}

export function renderLanePrompt(
  lane: LaneDefinition,
  opts: { repoRoot: string; worktreePath: string }
): string {
  const exclusions =
    lane.writeZoneExclusions.length > 0
      ? `\nExclusions (do NOT edit): ${lane.writeZoneExclusions.join(", ")}.`
      : "";
  const guardrails = lane.guardrails.map((item) => `- ${item}`).join("\n");
  const startChecks = lane.startChecks.map((cmd) => `- \`${cmd}\``).join("\n");

  return [
    `You are ${lane.id} (${lane.label}), 1 of 6 parallel autonomous improvement sessions on mattbutlerengineering.`,
    "Priorities: (1) ZERO conflicts with the other 5 sessions, (2) SMALL PRs (<250 LOC), (3) TRACK & CLOSE every unit of work as a GitHub issue, (4) MERGE AS SOON AS GREEN, (5) NEVER STOP TO ASK QUESTIONS.",
    "",
    "## Worktree Binding",
    `- Assigned worktree: \`${opts.worktreePath}\` — ALL reads, edits, and git commands MUST run inside \`${opts.worktreePath}\`. NEVER mutate \`${opts.repoRoot}\`.`,
    `- Start by checking \`git status --porcelain\`; if clean, run \`git fetch origin main\`, check out \`lane/${lane.shortName}-$(date -u +%Y%m%d-%H%M)\` from \`origin/main\`, delete merged local \`lane/${lane.shortName}-*\` branches, and run \`pnpm bootstrap:worktree\`.`,
    "",
    "## Exclusive Write Zone",
    `Allowed paths: ${lane.writeZone.join(", ")}.${exclusions}`,
    `Shared-File Embargo (DO NOT TOUCH): ${SHARED_FILE_EMBARGO.join(", ")}.`,
    "Before every commit, run `git diff --name-only` and confirm 100% of changed files stay inside your Write Zone.",
    "",
    "## Mission & Lane Guardrails",
    lane.mission,
    guardrails,
    "",
    "## Initial Checks",
    startChecks,
    "",
    "## Continuous Fast-Merge Loop",
    "1. Claim one eligible open `ready` issue in your Write Zone (`in-progress`), skipping `in-progress`, `has-pr`, `ready-for-human`, `vetoed`, `deferred`, `wontfix`, and `feature-proposal`.",
    "2. Apply TDD (RED -> GREEN -> REFACTOR), run package-local typecheck/test/lint and Zero-Touch Audit before pushing.",
    '3. Open a ready PR targeting `main` with `Closes #<N>`, swap `in-progress` to `has-pr`, and arm `gh pr merge <PR> --auto --squash --subject "<title> (#<PR>)" --delete-branch`.',
    "4. Shepherd until merged, confirm issue is CLOSED with `has-pr` stripped, reset to fresh `origin/main`, and continue until no eligible work remains or 3 consecutive attempts fail.",
  ].join("\n");
}

export function renderResumePrompt(lane: LaneDefinition): string {
  return `Reset to fresh origin/main (cleaning merged local lane/${lane.shortName}-* branches) and continue the Continuous Fast-Merge Loop on the next eligible ready issue in ${lane.id}'s Exclusive Write Zone.`;
}
