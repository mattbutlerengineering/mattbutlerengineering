/**
 * Live form-fill score (#11644, feeds #10775): the ten phrasings for each of the nine staff forms
 * through the real `POST /api/gen/form-fill` route and the real model. Opt-in only, it costs money:
 * skipped unless RUN_FORM_FILL_LIVE=1, so CI never calls a model. Run from services/agent:
 *
 *   pnpm test:live-form-fill   (needs RUN_FORM_FILL_LIVE=1 and a model key, see the kill test)
 *
 * Auth, the database and the spend ledger are stubbed. The guest and slot lookups call the
 * reservation API at API_BASE_URL, so point it at a seeded API for the newReservation and guest
 * forms; a failed lookup scores as a rejected turn. The fixtures say "now" is 2026-12-03, but the
 * prompt carries the real date, so relative-date fixtures drift. A 429 is `inconclusive`, never a
 * fail. It prints "<form>: N/10" per form, then cost per turn and per filled form from the route's
 * `gen-form-fill cost log` lines (a turn with no cost line is reported missing, never zero).
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

const LIVE = process.env.RUN_FORM_FILL_LIVE === "1";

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
    req.user = { id: "form-fill-live-score" };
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
import { createPacer, minIntervalMs } from "./gen-onboarding-kill-test.js";
import {
  formatFormFillScores,
  scoreFormFillSuite,
  scoreFormFillTurn,
  type FormFillScore,
} from "./gen-form-fill-live-score.js";
import {
  createCostLogSink,
  formatFormFillCosts,
  turnCostMicroUsd,
  type FormFillFormCost,
  type FormFillTurnCost,
} from "./gen-form-fill-live-cost.js";
import { GEN_PROVIDER, genPricingFor } from "./gen-stream.js";
import { loadFormFillSuites } from "./gen-form-fill-live-suites.js";

const TABLES = ["t2", "t4", "t6", "t8"].map((id) => ({
  id,
  name: id,
  capacity: Number(id.slice(1)),
}));

function ndjson(payload: string): unknown[] {
  return payload
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as unknown);
}

describe.skipIf(!LIVE)("form-fill live score (live model)", () => {
  let app: FastifyInstance;
  const costSink = createCostLogSink();

  beforeAll(async () => {
    const key = process.env.GEN_PROVIDER === "google" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY";
    if (!process.env[key]) throw new Error(`${key} is required for the live form-fill score`);
    app = await buildApp({ logger: { level: "info", stream: costSink.stream } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("scores the nine forms", { timeout: 3_600_000 }, async () => {
    const { today, suites } = await loadFormFillSuites();
    const pace = createPacer(minIntervalMs(process.env));
    const scores: FormFillScore[] = [];
    const costs: FormFillFormCost[] = [];
    const rates = genPricingFor(GEN_PROVIDER);
    for (const { form, draft, fixtures } of suites) {
      const turnCosts = new Map<string, FormFillTurnCost>();
      costs.push({ form, turns: [] });
      scores.push(
        await scoreFormFillSuite(
          form,
          fixtures,
          async (phrasing) => {
            const res = await app.inject({
              method: "POST",
              url: "/api/gen/form-fill",
              payload: {
                messages: [{ role: "user", content: phrasing }],
                form,
                venueId: process.env.FORM_FILL_VENUE_ID ?? "live-score-venue",
                draft,
                tables: TABLES,
                date: today,
                timeZone: "America/New_York",
              },
            });
            // A 429 is a rate limit, not a wrong patch: the suite waits and retries it.
            if (res.statusCode !== 429) expect(res.statusCode, res.body).toBe(200);
            const lines = res.statusCode === 200 ? ndjson(res.body) : [];
            const costLines = costSink.drain();
            if (res.statusCode === 200) {
              // No cost line is missing (null), never zero.
              const expected = fixtures.find((f) => f.phrasing === phrasing)?.expected ?? {};
              turnCosts.set(phrasing, {
                costMicroUsd:
                  costLines.length === 0
                    ? null
                    : costLines.reduce((sum, l) => sum + turnCostMicroUsd(l, rates), 0),
                filled: scoreFormFillTurn(lines, expected).outcome === "correct",
              });
            }
            return { statusCode: res.statusCode, lines };
          },
          undefined,
          pace
        )
      );
      costs[costs.length - 1] = {
        form,
        turns: fixtures.map(
          (f) => turnCosts.get(f.phrasing) ?? { costMicroUsd: null, filled: false }
        ),
      };
    }
    console.info(formatFormFillScores(scores));
    console.info(formatFormFillCosts(costs));
  });
});
