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
import { readFile } from "node:fs/promises";
import { generateText, stepCountIs, type ToolSet } from "ai";
import { catalog } from "@mbe/rialto-catalog/catalog";
import { loadBaseline, loadCases } from "./load.js";
import { scoreRecorded } from "./recorded.js";
import { evaluateGate, parseThreshold } from "./gate.js";
import { scoreCase, summarize } from "./score.js";
import type { CaseScore, ChatEvalCase, ToolCall } from "./types.js";
import { GEN_MODEL_ID } from "../../src/routes/gen-stream.js";
import { genLanguageModel, resolveGenProvider } from "../../src/routes/gen-provider.js";
import {
  buildAgentSystemPrompt,
  chatComponentReference,
  type ChatPage,
} from "../../src/routes/gen-agent-prompt.js";
import { createAgentTools } from "../../src/routes/gen-agent-tools.js";
import {
  activeToolNames,
  createLoadToolsTool,
  LOAD_TOOLS,
} from "../../src/routes/gen-agent-tool-groups.js";

const MAX_STEPS = 4;
const CANNED_RESULT = JSON.stringify({ ok: true, note: "eval stub: no real data" });
const silentLog = { info() {}, warn() {}, error() {}, debug() {} } as never;

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function stubbedTools(c: ChatEvalCase): ToolSet {
  const real = createAgentTools(silentLog, {} as Parameters<typeof createAgentTools>[1], {
    venueId: c.context.venueId,
    timeZone: c.context.timeZone,
  });
  const stubbed = Object.fromEntries(
    Object.entries(real).map(([name, def]) => [
      name,
      { ...def, execute: async () => CANNED_RESULT },
    ])
  ) as ToolSet;
  return { ...stubbed, [LOAD_TOOLS]: createLoadToolsTool() };
}

async function runLive(cases: readonly ChatEvalCase[], modelId: string): Promise<CaseScore[]> {
  const model = genLanguageModel(resolveGenProvider(process.env.GEN_PROVIDER), modelId);
  const scores: CaseScore[] = [];
  for (const c of cases) {
    const page = c.context.page as ChatPage | undefined;
    const result = await generateText({
      model,
      system: buildAgentSystemPrompt({
        venueId: c.context.venueId,
        timeZone: c.context.timeZone,
        page,
        focusDate: c.context.focusDate,
        now: new Date(c.context.now),
        catalogPrompt: chatComponentReference(catalog.prompt()),
      }),
      prompt: c.request,
      tools: stubbedTools(c),
      stopWhen: stepCountIs(MAX_STEPS),
      prepareStep: ({ steps }) => ({
        activeTools: activeToolNames({ page }, steps) as never,
      }),
    });
    const calls: ToolCall[] = result.steps.flatMap((s) =>
      s.toolCalls.map((t) => ({
        name: t.toolName,
        args: (t.input ?? {}) as Record<string, unknown>,
      }))
    );
    scores.push(scoreCase(c, { calls, text: result.text }));
  }
  return scores;
}

async function main(): Promise<void> {
  const cases = await loadCases(new URL("./cases.json", import.meta.url));
  const baseline = await loadBaseline(new URL("./baseline.json", import.meta.url));
  const recordedFile = argValue("--recorded");
  const live = process.argv.includes("--live");
  if (!recordedFile && !live) throw new Error("pass --recorded <file> or --live");
  const modelId = argValue("--model") ?? GEN_MODEL_ID;
  const scores = recordedFile
    ? scoreRecorded(cases, JSON.parse(await readFile(recordedFile, "utf8")) as unknown)
    : await runLive(cases, modelId);
  for (const s of scores) console.info(JSON.stringify(s));
  const summary = summarize(scores);
  const threshold = argValue("--threshold");
  const gate = evaluateGate(
    summary,
    baseline,
    threshold === undefined ? {} : { minPassRate: parseThreshold(threshold) }
  );
  console.info(JSON.stringify({ summary, gate }));
  if (live && process.argv.includes("--record-baseline")) {
    const recordedAt = new Date().toISOString().slice(0, 10);
    console.info(
      JSON.stringify(
        {
          baseline: {
            model: modelId,
            recordedAt,
            passRate: summary.passRate,
            cases: summary.cases,
          },
        },
        null,
        2
      )
    );
  }
  if (!gate.pass) process.exitCode = 1;
}

await main();
