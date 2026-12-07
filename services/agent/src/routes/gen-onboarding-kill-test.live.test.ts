/**
 * Live #9381 kill test (#9473): the ten phrasings through the real
 * `POST /api/gen/onboarding` route and the real cheap model. Opt-in only, it
 * costs money. Auth, the database and the spend ledger are stubbed; the model,
 * the tool and the route are not. Run from services/agent:
 *
 *   RUN_ONBOARDING_KILL_TEST=1 GEN_PROVIDER=google GEMINI_API_KEY=... \
 *     pnpm exec vitest run src/routes/gen-onboarding-kill-test.live.test.ts
 *
 * (Use ANTHROPIC_API_KEY=... and no GEN_PROVIDER for the Anthropic model.)
 *
 * The free Gemini tier allows 15 requests a minute, and one turn can make
 * several model calls. The turns are paced `KILL_TEST_MIN_INTERVAL_MS` apart
 * (default 8000). A rate-limited turn is retried three times after 45 s, then
 * recorded `inconclusive`, and the decision is `incomplete` until it is rerun.
 *
 * It prints the markdown table and the decision for
 * docs/features/chat-first-hospitality/kill-test.md.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

const LIVE = process.env.RUN_ONBOARDING_KILL_TEST === "1";

vi.mock("../services/gen-spend-ceiling.js", async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  getGenSpendToday: vi.fn(async () => ({ generations: 0, costMicroUsd: 0 })),
  recordGenSpend: vi.fn(async () => {}),
  trackGenSpend: vi.fn(async () => {}),
  isSpendTrackingDegraded: vi.fn(() => false),
}));
vi.mock("@mbe/auth/fastify", () => ({
  authPlugin: vi.fn(async () => {}),
  getAuthPluginOptionsFromEnv: vi.fn(() => ({})),
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: "kill-test-owner" };
  }),
  requireOwnershipOrAdmin: vi.fn(() => vi.fn(async () => {})),
}));
vi.mock("../services/session.js", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  sessionService: {},
}));
vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn(),
  cancelSession: vi.fn(),
  getActiveSessionCount: vi.fn().mockReturnValue(0),
}));
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("../services/orchestrator.js", () => ({ orchestratorService: { decompose: vi.fn() } }));

import { buildApp } from "../app.js";
import { resetOnboardingSpendForTests } from "../services/gen-onboarding-ceiling.js";
import { KILL_TEST_PHRASINGS } from "./gen-onboarding-kill-test.fixture.js";
import {
  createPacer,
  formatKillTestTable,
  killTestDecision,
  minIntervalMs,
  runKillTestTurn,
  scoreKillTestTurn,
  type KillTestTurn,
} from "./gen-onboarding-kill-test.js";

function ndjson(payload: string): unknown[] {
  return payload
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as unknown);
}

describe.skipIf(!LIVE)("onboarding kill test (live model)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const key = process.env.GEN_PROVIDER === "google" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY";
    if (!process.env[key]) throw new Error(`${key} is required for the live kill test`);
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("runs the ten phrasings and records the decision", { timeout: 1_800_000 }, async () => {
    const rows: Array<{
      phrasing: string;
      expected: (typeof KILL_TEST_PHRASINGS)[number]["expected"];
      turn: KillTestTurn;
    }> = [];
    const pace = createPacer(minIntervalMs(process.env));
    for (const { phrasing, expected, ambiguous } of KILL_TEST_PHRASINGS) {
      await pace();
      const turn = await runKillTestTurn(
        async () => {
          // Each attempt is a fresh onboarding: the per-user ceiling must not end the run.
          resetOnboardingSpendForTests();
          const res = await app.inject({
            method: "POST",
            url: "/api/gen/onboarding",
            payload: {
              messages: [{ role: "user", content: phrasing }],
              step: "locationTime",
              draft: { ianaTimezone: "", currencyCode: "" },
            },
          });
          // A 429 is a rate limit, not a wrong patch: runKillTestTurn waits and retries it.
          if (res.statusCode !== 429) expect(res.statusCode, res.body).toBe(200);
          return {
            statusCode: res.statusCode,
            lines: res.statusCode === 200 ? ndjson(res.body) : [],
          };
        },
        (lines) => scoreKillTestTurn(lines, expected, !!ambiguous)
      );
      rows.push({ phrasing, expected, turn });
    }
    console.info(formatKillTestTable(rows));
    // A bad key or network error would read as ten rejections and a false "kill".
    const failed = rows.filter((r) => r.turn.note === "generation failed").length;
    expect(failed, "turns failed to generate; fix the run before reading a decision").toBe(0);
    const verdict = killTestDecision(rows.map((r) => r.turn.outcome));
    console.info(
      verdict.decision === "incomplete"
        ? `Decision: incomplete. ${verdict.inconclusive} of ${verdict.total} turns were rate limited and need a rerun.`
        : `Wrong or rejected: ${verdict.failures} of ${verdict.total}. Decision: ${verdict.decision}.`
    );
  });
});
