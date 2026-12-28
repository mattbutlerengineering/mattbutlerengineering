import { describe, it, expect } from "vitest";
import { buildAgentSystemPrompt } from "./gen-agent-prompt.js";
import { createAgentTools } from "./gen-agent-tools.js";
import { createCodeModeTool, CODE_MODE_TOOL_NAME } from "./gen-agent-code-mode.js";

const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
const venue = { venueId: "v", timeZone: "UTC" };

/** #14023: guidance that keeps a turn from spending a step on a read it does not need. */
describe("chat step guidance", () => {
  it("proposes a no-show or cancellation without looking the deposit up first", () => {
    const prompt = buildAgentSystemPrompt({
      ...venue,
      catalogPrompt: "",
      now: new Date("2026-12-13T18:00:00Z"),
    });
    expect(prompt).toMatch(/without looking the deposit up first/);
    expect(prompt).toMatch(/may capture or refund the deposit/);
  });

  // The table check runs only after staff Confirm, so reading statuses first is still useful.
  it("does not tell the model to skip reading table statuses before seating", () => {
    const tools = createAgentTools(log, {} as never, venue);
    expect(tools.seat_reservation?.description).not.toMatch(/read statuses|checks the table/i);
  });

  it("points a question spanning several reads at run_venue_query", () => {
    const tools = createCodeModeTool({ api: {} as never, log, ...venue });
    expect(tools[CODE_MODE_TOOL_NAME]?.description).toMatch(
      /instead of calling several read tools/
    );
  });
});
