import { Command } from "commander";
import type { AgentSession, ApiResponse, PaginatedResponse } from "@mbe/types";
import { createAgentApiClient } from "../../cli-api-client.js";
import { formatStatus, formatCost } from "./shared.js";

function printSessionCost(session: AgentSession): void {
  const { inputTokens, outputTokens } = session;
  const tokens =
    inputTokens === null || outputTokens === null
      ? "-"
      : `${inputTokens.toLocaleString("en-US")} in, ${outputTokens.toLocaleString("en-US")} out`;

  console.log(`Session:    ${session.id}`);
  console.log(`Task:       ${session.taskDescription}`);
  console.log(`Status:     ${formatStatus(session.status)}`);
  console.log(`Cost:       ${session.costUsd === null ? "-" : formatCost(session.costUsd)}`);
  console.log(`Turns:      ${session.numTurns ?? "-"}`);
  console.log(`Tokens:     ${tokens}`);
}

// The server returns at most 100 sessions a page, newest first.
async function fetchAllSessions(): Promise<AgentSession[]> {
  const client = createAgentApiClient();
  // Keyed by id: a session created mid-read pushes one onto the next page again.
  const sessions = new Map<string, AgentSession>();
  let hasNext = true;
  for (let page = 1; hasNext; page++) {
    const response = await client.request<PaginatedResponse<AgentSession>>(
      `/v1/sessions?limit=100&page=${page}`
    );
    for (const session of response.data) sessions.set(session.id, session);
    hasNext = response.pagination.hasNext;
  }
  return [...sessions.values()];
}

export const costCommand = new Command("cost")
  .argument("[id]")
  .description("Show the cost of a session, or a cost summary for all sessions")
  .option("--summary", "Show aggregated cost summary across all sessions", false)
  .action(async (id: string | undefined, options: { summary: boolean }) => {
    try {
      if (options.summary || !id) {
        // Summary mode: fetch all sessions and aggregate
        const sessions = await fetchAllSessions();

        if (sessions.length === 0) {
          console.log("No sessions found.");
          return;
        }

        console.log("Cost Summary");
        console.log("────────────");
        console.log("");

        const totalCost = sessions.reduce((s, sess) => s + (sess.costUsd ?? 0), 0);
        const succeeded = sessions.filter((s) => s.status === "succeeded").length;
        const failed = sessions.filter((s) => s.status === "failed").length;

        console.log(
          `Sessions:   ${sessions.length} total (${succeeded} succeeded, ${failed} failed)`
        );
        console.log(`Total cost: ${formatCost(totalCost)}`);
        console.log(`Avg cost:   ${formatCost(totalCost / sessions.length)}`);

        const withCost = sessions.filter((s) => s.costUsd !== null && s.costUsd > 0);
        if (withCost.length > 0) {
          const maxSession = withCost.reduce((a, b) =>
            (a.costUsd ?? 0) > (b.costUsd ?? 0) ? a : b
          );
          console.log(
            `Max cost:   ${formatCost(maxSession.costUsd ?? 0)} (${maxSession.id.slice(0, 16)}...)`
          );
        }

        console.log("");
        console.log("Recent Sessions");
        console.log("───────────────");

        const sessionHeader = [
          "ID".padEnd(28),
          "Status".padEnd(14),
          "Cost".padEnd(12),
          "Turns",
        ].join("  ");
        console.log(sessionHeader);
        console.log("─".repeat(sessionHeader.length));

        for (const session of sessions.slice(0, 20)) {
          const row = [
            session.id.padEnd(28),
            formatStatus(session.status).padEnd(14),
            (session.costUsd !== null ? formatCost(session.costUsd) : "-").padEnd(12),
            session.numTurns !== null ? String(session.numTurns) : "-",
          ].join("  ");
          console.log(row);
        }
      } else {
        // One session
        const response = await createAgentApiClient().request<ApiResponse<AgentSession>>(
          `/v1/sessions/${id}`
        );

        console.log("Cost Breakdown");
        console.log("──────────────");
        console.log("");
        printSessionCost(response.data);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Error: ${message}`);
      process.exit(1);
    }
  });
