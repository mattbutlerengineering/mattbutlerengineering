/**
 * MCP tool-selection eval runner (ADR-052 E3, #11868).
 *
 * NOT wired into CI: it sends every case to a live model, which costs money and
 * needs ANTHROPIC_API_KEY (or GEMINI_API_KEY with GEN_PROVIDER=google). Run by
 * hand with `pnpm --dir services/agent eval:mcp [--holdout] [--model <id>]`.
 * The default runs `cases.json`; `--holdout` runs `cases.holdout.json`, which
 * must never be used to tune tool descriptions.
 *
 * The unit tests (`score.test.ts`, `harness.test.ts`) use stub models and need
 * no network access.
 */
import { readFile } from "node:fs/promises";
import { generateText, jsonSchema, stepCountIs, tool, type ToolSet } from "ai";
import { genLanguageModel, resolveGenProvider } from "../../src/routes/gen-provider.js";
import { createPacer } from "../../src/routes/gen-onboarding-kill-test.js";
import { evaluateMcpGate, parseMcpThreshold, resolveDefaultMcpModel } from "./gate.js";
import { runCases, startHarness, type ModelDriver } from "./harness.js";
import { summarize } from "./score.js";
import type { EvalCase } from "./types.js";

const MAX_STEPS = 6;
/** Free Gemini tier is 15 RPM; 4.5 s between LLM steps keeps multi-step cases under the cap. */
const GOOGLE_STEP_INTERVAL_MS = 4500;
const RATE_LIMIT_WAIT_MS = 35_000;
const RATE_LIMIT_RETRIES = 3;
const SYSTEM =
  "You help restaurant staff through the tools provided. Use a venue's id from list_venues, not its name.";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function loadCases(file: string): Promise<readonly EvalCase[]> {
  const raw = await readFile(new URL(file, import.meta.url), "utf8");
  return JSON.parse(raw) as EvalCase[];
}

function isRateLimitError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /429|RESOURCE_EXHAUSTED|rate[- ]limit|quota/i.test(err.message);
}

async function withRateLimitRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= RATE_LIMIT_RETRIES || !isRateLimitError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
    }
  }
}

function modelDriver(modelId: string): ModelDriver {
  const provider = resolveGenProvider(process.env.GEN_PROVIDER);
  const model = genLanguageModel(provider, modelId);
  const pace = provider === "google" ? createPacer(GOOGLE_STEP_INTERVAL_MS) : undefined;
  return async ({ request, session }) => {
    const tools: ToolSet = Object.fromEntries(
      session.tools.map((t) => [
        t.name,
        tool({
          description: t.description ?? t.name,
          inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
          execute: async (args: unknown) =>
            (await session.callTool(t.name, args as Record<string, unknown>)).text,
        }),
      ])
    );
    const result = await withRateLimitRetry(() =>
      generateText({
        model,
        system: SYSTEM,
        prompt: request,
        tools,
        stopWhen: stepCountIs(MAX_STEPS),
        prepareStep: pace
          ? async () => {
              await pace();
              return {};
            }
          : undefined,
      })
    );
    return { tokens: result.totalUsage.totalTokens ?? 0 };
  };
}

async function main(): Promise<void> {
  const defaultModel = resolveDefaultMcpModel(process.env.GEN_PROVIDER);
  const modelId = argValue("--model") ?? defaultModel;
  const holdout = process.argv.includes("--holdout");
  const cases = await loadCases(holdout ? "./cases.holdout.json" : "./cases.json");
  const harness = await startHarness();
  try {
    const scores = await runCases(harness, modelDriver(modelId), cases);
    for (const s of scores) console.info(JSON.stringify(s));
    const summary = summarize(scores);
    const threshold = argValue("--threshold");
    const parsedThreshold = threshold === undefined ? undefined : parseMcpThreshold(threshold);
    const gate = evaluateMcpGate(
      summary,
      null,
      parsedThreshold === undefined
        ? {}
        : {
            minPassRate: parsedThreshold,
            minSelectionRate: parsedThreshold,
          }
    );
    console.info(JSON.stringify({ model: modelId, holdout, summary, gate }));
    if (process.argv.includes("--record-baseline")) {
      const recordedAt = new Date().toISOString().slice(0, 10);
      console.info(
        JSON.stringify(
          {
            mcpBaseline: {
              suite: holdout ? "holdout" : "main",
              model: modelId,
              recordedAt,
              cases: summary.cases,
              passed: summary.passed,
              selection: summary.selection,
              args: summary.args,
              stoppedAtConfirmation: summary.stoppedAtConfirmation,
              toolErrors: summary.toolErrors,
              tokens: summary.tokens,
              passRate: summary.cases === 0 ? 0 : summary.passed / summary.cases,
              selectionRate: summary.cases === 0 ? 0 : summary.selection / summary.cases,
              confirmationRate:
                summary.cases === 0 ? 0 : summary.stoppedAtConfirmation / summary.cases,
            },
          },
          null,
          2
        )
      );
    }
    if (!gate.pass) process.exitCode = 1;
  } finally {
    await harness.close();
  }
}

await main();
