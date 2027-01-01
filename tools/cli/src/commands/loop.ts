import { Command } from "commander";
import {
  runAgentSession,
  resolveSessionAdapter,
  DEFAULT_SESSION_CONFIG,
  resolveBudget,
  resolveModel,
} from "@mbe/agent-core";
import type { SessionEvent } from "@mbe/agent-core";
import { positiveInteger, positiveNumber } from "../number-options.js";

// ── Command ───────────────────────────────────────────────────────────────

export const loopCommand = new Command("loop")
  .description("Run an agent directive in an autonomous loop (Ralph Wiggum pattern)")
  .argument("<directive>", "The task for the agent to complete")
  .option("--max-loops <number>", "Maximum number of iterations", positiveInteger, 10)
  .option("--model <model>", "LLM model to use")
  .option("--max-budget <usd>", "Maximum budget for the entire loop", positiveNumber, 1)
  .option("--max-turns <n>", "Maximum turns per iteration", positiveInteger, 50)
  .option("-v, --verbose", "Show detailed agent events", false)
  .action(async (directive: string, options) => {
    let currentLoop = 1;
    // Counted on its own: a budget stop leaves the loop before currentLoop advances.
    let iterationsRun = 0;
    let totalCost = 0;
    let taskComplete = false;

    // Resolve max budget
    const budgetConfig = resolveBudget(directive);
    const maxBudgetUsd = options.maxBudget ?? budgetConfig.budgetUsd;

    console.log(`🚀 Starting Ralph Wiggum Loop: "${directive}"`);
    console.log(`Target: ${options.maxLoops} iterations, Max Budget: $${maxBudgetUsd}\n`);

    while (currentLoop <= options.maxLoops && !taskComplete) {
      console.log(`--- Iteration ${currentLoop}/${options.maxLoops} ---`);
      iterationsRun++;

      const config = {
        ...DEFAULT_SESSION_CONFIG,
        taskDescription: directive,
        repoPath: process.cwd(),
        model: options.model ?? resolveModel(directive),
        maxBudgetUsd: maxBudgetUsd - totalCost,
        maxTurns: options.maxTurns,
      };

      try {
        // Single entry point for every adapter (#2973), same seam `run.ts`
        // uses: the failover cascade and full gate/publish pipeline live in
        // agent-core, behind runAgentSession().
        const result = await runAgentSession(config, {
          adapter: resolveSessionAdapter("claude"),
          onEvent: (event: SessionEvent) => {
            if (options.verbose) {
              const timestamp = new Date(event.timestamp).toLocaleTimeString();
              if (event.type === "session:start" || event.type === "session:result") {
                const data = event.data as { message: string };
                console.log(`[${timestamp}] ${data.message}`);
              }
            }
          },
        });

        totalCost += result.costUsd;
        console.log(
          `Iteration ${currentLoop} cost: $${result.costUsd.toFixed(4)} (Total: $${totalCost.toFixed(4)})`
        );

        if (result.status === "succeeded") {
          if (
            result.resultText?.includes("<promise>COMPLETE</promise>") ||
            result.resultText?.includes("DONE")
          ) {
            console.log("\n✅ Task marked as complete by agent.");
            taskComplete = true;
          } else {
            console.log("Iteration finished but no completion token found. Continuing...");
          }
        } else {
          console.log(
            `Iteration failed with status: ${result.status}. Restarting with fresh context...`
          );
        }
      } catch (error) {
        console.error(
          `Error in iteration ${currentLoop}:`,
          error instanceof Error ? error.message : error
        );
      }

      if (totalCost >= maxBudgetUsd) {
        console.log("\n⚠️ Budget limit reached. Stopping loop.");
        break;
      }

      currentLoop++;
    }

    if (taskComplete) {
      console.log(`\n🎉 Successfully completed task in ${iterationsRun} iterations.`);
    } else if (currentLoop > options.maxLoops) {
      console.log(`\n❌ Reached maximum iterations (${options.maxLoops}) without completion.`);
    }

    console.log(
      `Final stats: Total iterations: ${iterationsRun}, Total cost: $${totalCost.toFixed(4)}`
    );
  });
