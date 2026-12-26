/**
 * Chat golden-transcript eval runner (#11914).
 *
 *   pnpm --dir services/agent eval:chat --recorded <file>   score recorded outputs, no model call
 *   pnpm --dir services/agent eval:chat --live [--model <id>]   run the cases against a live model
 *
 * Both exit non-zero when the gate fails (default 90% pass rate, no more than a 5 point drop from
 * `baseline.json`; override with `--threshold <percent>`). `--live` needs ANTHROPIC_API_KEY (or
 * GEMINI_API_KEY with GEN_PROVIDER=google), spends model calls, and is Owner-run: CI cannot (the repo
 * has no key). `--live --record-baseline` prints the baseline.json body to commit.
 *
 * Live mode sends the chat's real system prompt and tool definitions; every tool's `execute` is
 * replaced with a canned reply so the run measures the model's choices, not the API behind them.
 */
import { readFile, writeFile } from "node:fs/promises";
import { generateText, stepCountIs, type ToolSet } from "ai";
import { catalog } from "@mbe/rialto-catalog/catalog";
import { loadBaseline, loadCases } from "./load.js";
import { scoreRecorded } from "./recorded.js";
import { evaluateGate, parseThreshold } from "./gate.js";
import { scoreCase, summarize } from "./score.js";
import type { Baseline, CaseScore, ChatEvalCase, ToolCall } from "./types.js";
import { GEN_MODEL_ID } from "../../src/routes/gen-stream.js";
import { genLanguageModel, resolveGenProvider } from "../../src/routes/gen-provider.js";
import { createPacer } from "../../src/routes/gen-onboarding-kill-test.js";
import {
  buildAgentSystemPrompt,
  chatComponentReference,
  type ChatPage,
} from "../../src/routes/gen-agent-prompt.js";
import { CONFIRMATION_PENDING, createAgentTools } from "../../src/routes/gen-agent-tools.js";
import { GEN_WRITE_TOOLS } from "../../src/routes/gen-runner.js";
import {
  CODE_MODE_TOOL_NAME,
  createCodeModeTool,
  isCodeModeEnabled,
} from "../../src/routes/gen-agent-code-mode.js";
import {
  activeToolNames,
  createLoadToolsTool,
  LOAD_TOOLS,
} from "../../src/routes/gen-agent-tool-groups.js";

const MAX_STEPS = 4;
/** Free Gemini tier is 15 RPM; 4.5 s between LLM steps keeps multi-step cases under the cap. */
const GOOGLE_STEP_INTERVAL_MS = 4500;
const RATE_LIMIT_WAIT_MS = 35_000;
const RATE_LIMIT_RETRIES = 3;
const CANNED_RESULT = JSON.stringify({ ok: true, note: "eval stub: no real data" });
const silentLog = { info() {}, warn() {}, error() {}, debug() {} } as never;

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function parsePositiveBudget(flag: string, raw: string): number {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${flag} must be a positive number, got "${raw}"`);
  }
  return value;
}

function isRateLimitError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /429|503|UNAVAILABLE|high demand|RESOURCE_EXHAUSTED|rate[- ]limit|quota/i.test(
    err.message
  );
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

type CodeModeOverride = "on" | "off" | "auto";

function resolveCodeModeOverride(argv: readonly string[]): CodeModeOverride {
  if (argv.includes("--code-mode")) return "on";
  if (argv.includes("--no-code-mode")) return "off";
  return "auto";
}

function resolveCaseCodeMode(c: ChatEvalCase, override: CodeModeOverride): boolean {
  if (override === "on") return true;
  if (override === "off") return false;
  return c.context.codeMode ?? isCodeModeEnabled();
}

function stubbedResult(name: string, input: Record<string, unknown>): string {
  if (GEN_WRITE_TOOLS.has(name)) {
    return JSON.stringify(CONFIRMATION_PENDING);
  }
  if (name === "lookup_reservation") {
    const guestName = typeof input.guestName === "string" ? input.guestName : "Guest";
    const date = typeof input.date === "string" ? input.date : "today";
    return JSON.stringify({
      reservations: [
        {
          id: "res-eval-stub",
          guestName,
          partySize: 2,
          status: "CONFIRMED",
          localDateTime: `${date} 7:00 PM`,
        },
      ],
      note: "eval stub: no real data",
    });
  }
  if (name === "check_availability") {
    return JSON.stringify({
      slots: [
        { localTime: "18:00", available: true },
        { localTime: "19:30", available: true },
      ],
      note: "eval stub: no real data",
    });
  }
  return CANNED_RESULT;
}

function stubbedTools(c: ChatEvalCase, codeModeEnabled: boolean): ToolSet {
  const real = createAgentTools(silentLog, {} as Parameters<typeof createAgentTools>[1], {
    venueId: c.context.venueId,
    timeZone: c.context.timeZone,
    floorPlanId: c.context.focus?.kind === "floorPlan" ? c.context.focus.id : undefined,
    incognito: c.context.incognito,
    autonomy: c.context.autonomy,
  });
  const codeMode = codeModeEnabled
    ? createCodeModeTool({
        api: {} as Parameters<typeof createCodeModeTool>[0]["api"],
        venueId: c.context.venueId,
        timeZone: c.context.timeZone,
        log: silentLog,
      })
    : {};
  const stubbed = Object.fromEntries(
    Object.entries({ ...real, ...codeMode }).map(([name, def]) => [
      name,
      {
        ...def,
        execute: async (input: unknown) =>
          stubbedResult(name, (input ?? {}) as Record<string, unknown>),
      },
    ])
  ) as ToolSet;
  return { ...stubbed, [LOAD_TOOLS]: createLoadToolsTool() };
}

async function runLive(
  cases: readonly ChatEvalCase[],
  modelId: string,
  codeModeOverride: CodeModeOverride
): Promise<CaseScore[]> {
  const provider = resolveGenProvider(process.env.GEN_PROVIDER);
  const model = genLanguageModel(provider, modelId);
  const pace = provider === "google" ? createPacer(GOOGLE_STEP_INTERVAL_MS) : undefined;
  const scores: CaseScore[] = [];
  for (const c of cases) {
    const codeModeEnabled = resolveCaseCodeMode(c, codeModeOverride);
    const page = c.context.page as ChatPage | undefined;
    const system = buildAgentSystemPrompt({
      venueId: c.context.venueId,
      timeZone: c.context.timeZone,
      page,
      focus: c.context.focus,
      focusDate: c.context.focusDate,
      incognito: c.context.incognito,
      autonomy: c.context.autonomy,
      recentEntities: c.context.recentEntities,
      now: new Date(c.context.now),
      catalogPrompt: chatComponentReference(catalog.prompt()),
    });
    const tools = stubbedTools(c, codeModeEnabled);
    const stepCap = c.maxSteps ?? MAX_STEPS;
    let latencyMs = 0;
    const result = await withRateLimitRetry(async () => {
      // Measure inside retry so 429 backoff waits are excluded, and subtract step pacer sleeps.
      let paceWaitMs = 0;
      const attemptStartedAt = Date.now();
      const res = await generateText({
        model,
        system,
        ...(c.history && c.history.length > 0
          ? { messages: [...c.history, { role: "user" as const, content: c.request }] }
          : { prompt: c.request }),
        tools,
        stopWhen: stepCountIs(stepCap),
        prepareStep: async ({ steps }) => {
          if (pace) {
            const paceStartedAt = Date.now();
            await pace();
            paceWaitMs += Math.max(0, Date.now() - paceStartedAt);
          }
          const active = activeToolNames(
            {
              page,
              incognito: c.context.incognito,
              autonomy: c.context.autonomy,
              hasVenue: Boolean(c.context.venueId),
              codeModeEnabled: codeModeEnabled && Boolean(tools[CODE_MODE_TOOL_NAME]),
            },
            steps
          );
          return active.length === 0
            ? { toolChoice: "none" as const }
            : { activeTools: active as never };
        },
      });
      latencyMs = Math.max(0, Date.now() - attemptStartedAt - paceWaitMs);
      return res;
    });
    const calls: ToolCall[] = result.steps.flatMap((s) =>
      s.toolCalls.map((t) => ({
        name: t.toolName,
        args: (t.input ?? {}) as Record<string, unknown>,
      }))
    );
    scores.push(
      scoreCase(c, {
        calls,
        text: result.text,
        steps: result.steps.length,
        tokens: result.totalUsage.totalTokens ?? 0,
        latencyMs,
      })
    );
  }
  return scores;
}

async function main(): Promise<void> {
  const cases = await loadCases(new URL("./cases.json", import.meta.url));
  const baselineUrl = new URL("./baseline.json", import.meta.url);
  const baseline = await loadBaseline(baselineUrl);
  const recordedFile = argValue("--recorded");
  const live = process.argv.includes("--live");
  if (!recordedFile && !live) throw new Error("pass --recorded <file> or --live");
  const modelId = argValue("--model") ?? (recordedFile ? "recorded" : GEN_MODEL_ID);
  const codeModeOverride = resolveCodeModeOverride(process.argv);
  const codeModeLabel =
    codeModeOverride !== "auto" ? codeModeOverride : isCodeModeEnabled() ? "env-on" : "per-case";
  const scores = recordedFile
    ? scoreRecorded(cases, JSON.parse(await readFile(recordedFile, "utf8")) as unknown)
    : await runLive(cases, modelId, codeModeOverride);
  for (const s of scores) console.info(JSON.stringify(s));
  const summary = summarize(scores);
  const threshold = argValue("--threshold");
  const maxAvgTokens = argValue("--max-avg-tokens");
  const maxP95LatencyMs = argValue("--max-p95-latency-ms");
  const override = {
    ...(threshold === undefined ? {} : { minPassRate: parseThreshold(threshold) }),
    ...(maxAvgTokens === undefined
      ? {}
      : { maxAvgTokens: parsePositiveBudget("--max-avg-tokens", maxAvgTokens) }),
    ...(maxP95LatencyMs === undefined
      ? {}
      : { maxP95LatencyMs: parsePositiveBudget("--max-p95-latency-ms", maxP95LatencyMs) }),
  };
  const gate = evaluateGate(
    summary,
    process.argv.includes("--no-baseline") ? null : baseline,
    override
  );
  console.info(JSON.stringify({ codeMode: codeModeLabel, summary, gate }));
  console.info(
    `chat-eval: ${gate.pass ? "pass" : "fail"} ${summary.passed}/${summary.cases} on ${modelId} (codeMode ${codeModeLabel}, security ${summary.securityPassed}/${summary.securityCases}, avgSteps ${summary.avgSteps.toFixed(2)}, avgTokens ${Math.round(summary.avgTokens)}, p95LatencyMs ${Math.round(summary.p95LatencyMs)})`
  );
  if (live && process.argv.includes("--record-baseline")) {
    const recordedAt = new Date().toISOString().slice(0, 10);
    const nextBaseline: { baseline: Baseline } = {
      baseline: {
        model: modelId,
        recordedAt,
        passRate: summary.passRate,
        cases: summary.cases,
        securityPassRate: summary.securityPassRate,
        avgSteps: Number(summary.avgSteps.toFixed(2)),
        avgTokens: Math.round(summary.avgTokens),
        p95LatencyMs: Math.round(summary.p95LatencyMs),
      },
    };
    const body = JSON.stringify(nextBaseline, null, 2);
    console.info(body);
    if (process.argv.includes("--write-baseline")) {
      await writeFile(baselineUrl, `${body}\n`, "utf8");
    }
  }
  if (!gate.pass) process.exitCode = 1;
}

await main();
