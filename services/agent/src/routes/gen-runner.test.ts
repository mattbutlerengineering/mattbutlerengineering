import { describe, it, expect, vi, beforeEach } from "vitest";
import type { GenRunner, GenRunnerConfig, GenStreamEvent } from "./gen-runner.js";

// Must mock before dynamic imports
vi.mock("ai", () => ({
  streamText: vi.fn(),
  tool: vi.fn((def: unknown) => def),
  stepCountIs: vi.fn((n: number) => ({ type: "stepCount", count: n })),
  Output: { json: vi.fn(() => ({ name: "json" })) },
}));

vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: vi.fn(() => ({ provider: "anthropic", modelId: "claude-haiku-4.5" })),
}));

vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: vi.fn(() =>
    vi.fn((modelId: string) => ({ provider: "google", modelId }))
  ),
}));

import { streamText } from "ai";
import { z } from "zod";
import { createGenRunner, genRunnerSystemPrompt } from "./gen-runner.js";

async function* mockAsyncIterable<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

const baseConfig: GenRunnerConfig = {
  systemPrompt: "You are a helpful assistant.",
  modelId: "claude-haiku-4.5",
  maxSteps: 5,
  maxOutputTokens: 2048,
};

describe("createGenRunner", () => {
  let runner: GenRunner;

  beforeEach(() => {
    vi.clearAllMocks();
    runner = createGenRunner(baseConfig);
  });

  describe("tool dispatch", () => {
    it("calls streamText with provided tools", async () => {
      const mockTool = {
        description: "A test tool",
        inputSchema: { parse: vi.fn() },
        execute: vi.fn().mockResolvedValue({ result: "ok" }),
      };
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await runner.run(
        [{ role: "user", content: "test" }],
        { test_tool: mockTool },
        async () => {}
      );

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.tools).toMatchObject({ test_tool: mockTool });
    });

    it("names the run for telemetry when a functionId is configured", async () => {
      vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await createGenRunner({ ...baseConfig, telemetryFunctionId: "form-fill" }).run(
        [{ role: "user", content: "test" }],
        {},
        async () => {}
      );

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.telemetry).toEqual({
        functionId: "form-fill",
        recordInputs: false,
        recordOutputs: false,
      });
    });

    it("turns recording off even when no functionId is configured", async () => {
      vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await runner.run([{ role: "user", content: "test" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.telemetry).toMatchObject({ recordInputs: false, recordOutputs: false });
    });

    it("passes stopWhen to streamText", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await runner.run([{ role: "user", content: "test" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.stopWhen).toBeDefined();
    });

    it("emits tool_status events for non-write non-render tools", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-1",
            toolName: "check_availability",
            input: { venueId: "v1" },
          },
          {
            type: "tool-result",
            toolCallId: "call-1",
            toolName: "check_availability",
            result: { slots: [] },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "check" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual({
        type: "tool_status",
        tool: "check_availability",
        status: "running",
      });
      expect(events).toContainEqual({
        type: "tool_status",
        tool: "check_availability",
        status: "complete",
      });
    });

    it("emits no events for the internal load_tools call (#11378)", async () => {
      const call = { toolCallId: "call-1", toolName: "load_tools" };
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { ...call, type: "tool-call", input: { groups: ["menus"] } },
          { ...call, type: "tool-result", output: { loaded: ["menus"] } },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "menus" }], {}, async (event) => {
        events.push(event);
      });

      expect(events.filter((e) => e.type === "tool_status")).toEqual([]);
    });

    it("emits a resource_card with server-derived fields for a mapped read tool, before its complete status", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-result",
            toolCallId: "call-rc",
            toolName: "list_tonight_changes",
            output: { changes: [{ change: "pacing", covers: 8 }], undoable: null },
          },
          {
            type: "tool-result",
            toolCallId: "call-rc2",
            toolName: "list_tonight_changes",
            output: { error: "Couldn't read tonight's availability." },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "tonight?" }], {}, async (event) => {
        events.push(event);
      });

      const cards = events.filter((e) => e.type === "resource_card");
      expect(cards).toEqual([
        {
          type: "resource_card",
          cardId: "call-rc",
          toolName: "list_tonight_changes",
          title: "Tonight's changes",
          fields: [{ field: "change-0", kind: "text", label: "Cap covers per slot", value: "8" }],
        },
      ]);
      expect(events.findIndex((e) => e.type === "resource_card")).toBeLessThan(
        events.findIndex((e) => e.type === "tool_status")
      );
    });

    it("emits suggestions, question and plan events from conversation tool results, before the tool status (#12048)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Done." },
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "suggest_followups",
            output: { event: { type: "suggestions", items: ["Seat a walk-in"] } },
          },
          {
            type: "tool-result",
            toolCallId: "c2",
            toolName: "ask_choice",
            output: {
              event: {
                type: "question",
                id: "q-1",
                prompt: "Which?",
                options: [
                  { id: "a", label: "A" },
                  { id: "b", label: "B" },
                ],
              },
            },
          },
          {
            type: "tool-result",
            toolCallId: "c3",
            toolName: "propose_plan",
            output: { error: "Plan not shown: too few" },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      const types = events.map((e) => e.type);
      expect(events.filter((e) => e.type === "suggestions")).toEqual([
        { type: "suggestions", items: ["Seat a walk-in"] },
      ]);
      expect(events.filter((e) => e.type === "question")).toHaveLength(1);
      expect(types).not.toContain("plan");
      expect(types.indexOf("text")).toBeLessThan(types.indexOf("suggestions"));
      expect(types.indexOf("suggestions")).toBeLessThan(types.indexOf("tool_status"));
    });

    it("shows one resource_card when a tool returns the same card twice in a turn (#11183)", async () => {
      const output = { changes: [{ change: "pacing", covers: 8 }], undoable: null };
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "tool-result", toolCallId: "c1", toolName: "list_tonight_changes", output },
          { type: "tool-result", toolCallId: "c2", toolName: "list_tonight_changes", output },
          {
            type: "tool-result",
            toolCallId: "c3",
            toolName: "list_tonight_changes",
            output: { changes: [{ change: "pacing", covers: 10 }], undoable: null },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "tonight?" }], {}, async (event) => {
        events.push(event);
      });

      const cards = events.filter((e) => e.type === "resource_card");
      expect(cards.map((c) => (c as { cardId: string }).cardId)).toEqual(["c1", "c3"]);
      // Every call still reports its own status.
      expect(events.filter((e) => e.type === "tool_status")).toHaveLength(3);
    });

    it("marks a tool_status complete as failed when the tool result carries an error (#10895)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-result",
            toolCallId: "call-f",
            toolName: "close_dates",
            output: { error: "Couldn't close those dates right now. Nothing was changed." },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "close" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual({
        type: "tool_status",
        tool: "close_dates",
        status: "complete",
        failed: true,
      });
    });

    it("carries saved onto a failed tool_status complete (WO-0078)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-result",
            toolCallId: "call-saved",
            toolName: "seat_reservation",
            output: {
              error: "The arrival was already saved; check the timeline before trying again.",
              refused: true,
              saved: "The arrival",
              savedSteps: { confirmed: true, table: "4" },
            },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "seat them" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual({
        type: "tool_status",
        tool: "seat_reservation",
        status: "complete",
        failed: true,
        saved: "The arrival",
        savedSteps: { confirmed: true, table: "4" },
      });
    });

    it("leaves a successful tool_status complete unflagged", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-result",
            toolCallId: "call-ok",
            toolName: "close_dates",
            output: { closed: true },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "close" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual({
        type: "tool_status",
        tool: "close_dates",
        status: "complete",
      });
    });

    it("emits element events from render_component tool calls", async () => {
      const elementSpec = { id: "card-1", type: "Card", props: {}, children: [] };
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-2",
            toolName: "render_component",
            input: { elements: [elementSpec] },
          },
          {
            type: "tool-result",
            toolCallId: "call-2",
            toolName: "render_component",
            result: { rendered: true },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "show" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual({ type: "element", element: elementSpec });
      expect(events).toContainEqual({
        type: "tool_status",
        tool: "render_component",
        status: "complete",
      });
    });

    it("emits action_request for write tools", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-3",
            toolName: "create_reservation",
            input: { guestName: "Smith", date: "2026-06-18" },
          },
          {
            type: "tool-result",
            toolCallId: "call-3",
            toolName: "create_reservation",
            result: {},
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "book" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual({
        type: "action_request",
        actionId: "call-3",
        toolName: "create_reservation",
        toolInput: { guestName: "Smith", date: "2026-06-18" },
      });
    });

    it("attaches field descriptors to action_request for a configured write tool", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-9",
            toolName: "update_table_status",
            input: { table: "3", status: "DIRTY" },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const tools = {
        update_table_status: {
          inputSchema: z.object({
            table: z.string(),
            status: z.enum(["AVAILABLE", "OCCUPIED", "DIRTY", "READY"]),
          }),
        },
      };

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], tools, async (event) => {
        events.push(event);
      });

      const request = events.find((event) => event.type === "action_request");
      expect(request).toMatchObject({
        actionId: "call-9",
        fields: [
          { field: "table", kind: "table", value: "3" },
          { field: "status", kind: "select", value: "DIRTY" },
        ],
      });
    });

    it("adds what the tool looked up for the proposal (table options)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-11",
            toolName: "update_table_status",
            input: { table: "window", status: "DIRTY" },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const tools = {
        update_table_status: {
          inputSchema: z.object({ table: z.string(), status: z.enum(["AVAILABLE", "DIRTY"]) }),
          describeProposal: vi.fn().mockResolvedValue({
            options: { table: [{ value: "Window", label: "Window" }] },
            values: { table: "Window" },
          }),
        },
      };

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], tools, async (event) => {
        events.push(event);
      });

      expect(events.find((event) => event.type === "action_request")).toMatchObject({
        fields: [
          {
            field: "table",
            value: "Window",
            options: [{ value: "Window", label: "Window" }],
          },
          { field: "status" },
        ],
      });
    });

    it("still asks to confirm when the proposal lookup fails", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-12",
            toolName: "update_table_status",
            input: { table: "3", status: "DIRTY" },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const tools = {
        update_table_status: {
          inputSchema: z.object({ table: z.string(), status: z.enum(["AVAILABLE", "DIRTY"]) }),
          describeProposal: vi.fn().mockRejectedValue(new Error("down")),
        },
      };

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], tools, async (event) => {
        events.push(event);
      });

      expect(events.find((event) => event.type === "action_request")).toMatchObject({
        actionId: "call-12",
        fields: [{ field: "table", value: "3" }, { field: "status" }],
      });
    });

    // #11213: a rejected proposal gets no card, and a reply asking to confirm one is corrected.
    it("builds no card for a proposal the tool rejects", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-13",
            toolName: "modify_reservation",
            input: { reservationId: "t1" },
          },
          { type: "text-delta", text: "Please confirm or cancel the change." },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const tools = {
        modify_reservation: {
          inputSchema: z.object({ reservationId: z.string() }),
          describeProposal: vi.fn().mockResolvedValue({ rejected: "Not a booking." }),
        },
      };

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], tools, async (event) => {
        events.push(event);
      });

      expect(events.some((event) => event.type === "action_request")).toBe(false);
      expect(JSON.stringify(events)).toContain("Nothing was proposed");
    });

    it("adds no notice when a rejected call is followed by a clarifying question", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-14",
            toolName: "cancel_reservation",
            input: { guestName: "Okafor" },
          },
          { type: "text-delta", text: "Which booking do you mean?" },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const tools = {
        cancel_reservation: {
          inputSchema: z.object({ guestName: z.string() }),
          describeProposal: vi.fn().mockResolvedValue({ rejected: "Not a booking." }),
        },
      };

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], tools, async (event) => {
        events.push(event);
      });

      expect(JSON.stringify(events)).toContain("Which booking do you mean?");
      expect(JSON.stringify(events)).not.toContain("Nothing was proposed");
    });

    it("re-asks with per-field errors when a confirmed write's edited input is invalid", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-10",
            toolName: "update_table_status",
            input: { table: "3", status: "DIRTY" },
          },
          {
            type: "tool-result",
            toolCallId: "call-10",
            toolName: "update_table_status",
            output: {
              error: "bad",
              fieldErrors: { status: "Pick a status" },
              toolInput: { table: "3", status: "NOPE" },
            },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const tools = {
        update_table_status: {
          inputSchema: z.object({ table: z.string(), status: z.enum(["AVAILABLE", "DIRTY"]) }),
        },
      };

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], tools, async (event) => {
        events.push(event);
      });

      const requests = events.filter((event) => event.type === "action_request");
      expect(requests.at(-1)).toMatchObject({
        toolInput: { table: "3", status: "NOPE" },
        fields: expect.arrayContaining([
          expect.objectContaining({ field: "status", error: "Pick a status" }),
        ]),
      });
    });

    // The SDK reports a schema-invalid call as a tool-call with `invalid: true`, then
    // resends the error to the model. A confirm bar for it could never execute.
    it("does not ask the user to confirm a write tool call whose input is invalid", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-4",
            toolName: "change_tonight_availability",
            input: { change: "pacing" },
            dynamic: true,
            invalid: true,
            error: new Error("pacing needs covers"),
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "pace it" }], {}, async (event) => {
        events.push(event);
      });

      expect(events.some((event) => event.type === "action_request")).toBe(false);
    });
  });

  // #11178: "please confirm or cancel" with no card leaves staff nothing to click.
  describe("a confirmation ask with no proposal card", () => {
    const ASK = "I have prepared to mark the Pizza Rolls as sold out. Please confirm or cancel.";

    async function runWith(parts: unknown[]): Promise<GenStreamEvent[]> {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable(parts),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "86 the Pizza Rolls" }], {}, async (event) => {
        events.push(event);
      });
      return events;
    }

    const texts = (events: GenStreamEvent[]) =>
      events.flatMap((e) => (e.type === "text" ? [e.content] : [])).join("");

    it("tells staff to retry when the reply asks to confirm but no write was proposed", async () => {
      const events = await runWith([{ type: "text-delta", text: ASK }]);
      expect(texts(events)).toContain("Nothing was proposed");
    });

    it("tells staff to retry when the write call was invalid and dropped", async () => {
      const events = await runWith([
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "set_menu_item_availability",
          input: { availability: "86" },
          invalid: true,
          error: new Error("bad availability"),
        },
        { type: "text-delta", text: "Done preparing that." },
      ]);
      expect(texts(events)).toContain("Nothing was proposed");
    });

    it("stays quiet when the write was proposed with a card", async () => {
      const events = await runWith([
        {
          type: "tool-call",
          toolCallId: "c2",
          toolName: "set_menu_item_availability",
          input: { menu: "Summer", item: "Pizza Rolls", availability: "sold_out" },
        },
        { type: "text-delta", text: ASK },
      ]);
      expect(events.some((e) => e.type === "action_request")).toBe(true);
      expect(texts(events)).not.toContain("Nothing was proposed");
    });

    it("stays quiet when an invalid call was retried into a valid one", async () => {
      const events = await runWith([
        {
          type: "tool-call",
          toolCallId: "c3",
          toolName: "set_menu_item_availability",
          input: { availability: "86" },
          invalid: true,
          error: new Error("bad availability"),
        },
        {
          type: "tool-call",
          toolCallId: "c4",
          toolName: "set_menu_item_availability",
          input: { menu: "Summer", item: "Pizza Rolls", availability: "sold_out" },
        },
      ]);
      expect(texts(events)).not.toContain("Nothing was proposed");
    });

    it("stays quiet for an ordinary reply", async () => {
      const events = await runWith([{ type: "text-delta", text: "Tonight is quiet." }]);
      expect(texts(events)).not.toContain("Nothing was proposed");
    });
  });

  describe("permission denial", () => {
    it("emits permission_denied for blocked tool names", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "call-4",
            toolName: "WebSearch",
            input: { query: "bad" },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "search" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toContainEqual(
        expect.objectContaining({
          type: "permission_denied",
          toolName: "WebSearch",
        })
      );
    });
  });

  describe("streaming text events", () => {
    it("emits text events from text-delta", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Hello " },
          { type: "text-delta", text: "world" },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([
        { type: "text", content: "Hello " },
        { type: "text", content: "world" },
      ]);
    });

    // Live chat batch 8 (F29): text before a tool call and text after it are
    // separate steps, and joined bare they read "…for 2 people:Monday's slots…".
    it("starts a later step's text on a new paragraph", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Here are the open times:" },
          { type: "finish-step", finishReason: "tool-calls" },
          { type: "text-delta", text: "Monday's slots" },
          { type: "text-delta", text: " run every 15 minutes." },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([
        { type: "text", content: "Here are the open times:" },
        { type: "text", content: "\n\nMonday's slots" },
        { type: "text", content: " run every 15 minutes." },
      ]);
    });

    // F35: after a tool call the model restated its pre-tool sentence.
    it("drops a later step's restatement of the pre-tool sentence (F35)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Only Monday, October 26 is open." },
          { type: "finish-step", finishReason: "tool-calls" },
          { type: "text-delta", text: "Only Monday, October 26 " },
          { type: "text-delta", text: "is open. Pick a time." },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      const text = events.map((e) => (e.type === "text" ? e.content : "")).join("");
      expect(text).toBe("Only Monday, October 26 is open.\n\nPick a time.");
    });

    const OPEN = "Only Monday, October 26 is open.";
    it.each([
      [`${OPEN}\nBye.`, "\n\nBye."],
      [`${OPEN}\n\nBye.`, "\n\nBye."],
      [`\n\n${OPEN} Bye.`, "\n\nBye."],
      [`${OPEN}\n`, ""],
      [`\n\n${OPEN}`, ""],
      ["\n\nPick a time.", "\n\nPick a time."],
      ["\nPick a time.", "\n\nPick a time."],
    ])("appends only visible text for a later step %j (#10991)", async (later, appended) => {
      for (const chunks of [[later], [...later]]) {
        vi.mocked(streamText).mockReturnValueOnce({
          fullStream: mockAsyncIterable([
            { type: "text-delta", text: OPEN },
            { type: "finish-step", finishReason: "tool-calls" },
            ...chunks.map((text) => ({ type: "text-delta", text })),
            { type: "finish-step", finishReason: "stop" },
          ]),
          usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
          providerMetadata: Promise.resolve({}),
        } as never);

        const events: GenStreamEvent[] = [];
        await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
          events.push(event);
        });

        const text = events.map((e) => (e.type === "text" ? e.content : "")).join("");
        expect(text).toBe(OPEN + appended);
      }
    });

    // #11010: breaks already in the text count toward the step separator.
    it.each([
      [[`Here you go.\n\n${OPEN}`], ["Bye."], "Here you go.\n\nBye."],
      [[`Here you go.\n${OPEN}`], ["Bye."], "Here you go.\n\nBye."],
      [["Here you go.\n\n"], ["\n\nBye."], "Here you go.\n\nBye."],
      [["Here you go."], ["\n", "\n", "Bye."], "Here you go.\n\nBye."],
      [["Here you go.\n"], ["    indented()"], "Here you go.\n\n    indented()"],
      [["Here you go."], ["\n\n    indented()"], "Here you go.\n\n    indented()"],
    ])("separates steps %j and %j with one blank line", async (first, later, expected) => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          // An earlier step with the restated sentence, so the filter is active.
          { type: "text-delta", text: OPEN },
          { type: "finish-step", finishReason: "tool-calls" },
          ...first.map((text) => ({ type: "text-delta", text })),
          { type: "finish-step", finishReason: "tool-calls" },
          ...later.map((text) => ({ type: "text-delta", text })),
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      const text = events.map((e) => (e.type === "text" ? e.content : "")).join("");
      expect(text).toBe(`${OPEN}\n\n${expected}`);
    });

    it("keeps raw component-call text out of the reply (F36)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Tonight: ReservationLi" },
          { type: "text-delta", text: "st(items=[1" },
          { type: "text-delta", text: "]) is full." },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      const text = events.map((e) => (e.type === "text" ? e.content : "")).join("");
      expect(text).toBe("Tonight:  is full.");
    });

    it("scrubs a one-hump catalog component call from the reply (F36)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Tonight: Stack(gap=2" },
          { type: "text-delta", text: ") is full." },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      const text = events.map((e) => (e.type === "text" ? e.content : "")).join("");
      expect(text).toBe("Tonight:  is full.");
    });

    it("does not let a call cut off in one step swallow the next step's prose", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "text-delta", text: "Checking: ReservationList(items=[1" },
          { type: "finish-step", finishReason: "tool-calls" },
          { type: "text-delta", text: "Monday has 4 tables free." },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      const text = events.map((e) => (e.type === "text" ? e.content : "")).join("");
      expect(text).toContain("Monday has 4 tables free.");
      expect(text).not.toContain("ReservationList(");
    });

    it("adds no break before the first text when an earlier step had none", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "finish-step", finishReason: "tool-calls" },
          { type: "text-delta", text: "No bookings tonight." },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([{ type: "text", content: "No bookings tonight." }]);
    });
  });

  describe("output-token cap", () => {
    it("passes maxOutputTokens from config to streamText", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await runner.run([{ role: "user", content: "test" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.maxOutputTokens).toBe(2048);
      expect(call.providerOptions).toEqual({
        anthropic: { thinking: { type: "disabled" }, toolStreaming: true },
      });
    });

    it("emits each element as its JSON closes, and does not emit it again on tool-call", async () => {
      const first = JSON.stringify({ key: "a", type: "Input", props: { label: "Field 1" } });
      const second = JSON.stringify({ key: "b", type: "Input", props: { label: "Field 2" } });
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "tool-input-start", id: "call-1", toolName: "render_component" },
          { type: "tool-input-delta", id: "call-1", delta: `{"elements":[${first},` },
          { type: "tool-input-delta", id: "call-1", delta: `${second}]}` },
          {
            type: "tool-call",
            toolCallId: "call-1",
            toolName: "render_component",
            input: { elements: [JSON.parse(first), JSON.parse(second)] },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "form" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([
        { type: "element", element: JSON.parse(first) },
        { type: "element", element: JSON.parse(second) },
      ]);
    });

    it("fails the run when the model stops with finishReason length (cap hit)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "start" },
          { type: "finish-step", finishReason: "length" },
          { type: "finish", finishReason: "length" },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 2048 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await expect(
        runner.run([{ role: "user", content: "hi" }], {}, async () => {})
      ).rejects.toThrow(/maxOutputTokens \(2048\)/);
    });

    it("does not fail on a normal finishReason", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "finish-step", finishReason: "stop" },
          { type: "finish", finishReason: "stop" },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 10 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await expect(
        runner.run([{ role: "user", content: "hi" }], {}, async () => {})
      ).resolves.toBeUndefined();
    });
  });

  describe("model failure surfacing", () => {
    // ai@7 does NOT throw when the underlying model call fails (e.g. a 529 or
    // 401) — it yields a `{type: "error"}` part on fullStream and completes
    // normally. Without handling it, runner.run() resolves as if nothing went
    // wrong: the caller sees zero events and a clean return, not a failure.
    it("throws when fullStream yields an error part (model call failed)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "start" },
          { type: "error", error: new Error("529 overloaded") },
        ]),
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await expect(
        runner.run([{ role: "user", content: "hi" }], {}, async () => {})
      ).rejects.toThrow("529 overloaded");
    });

    // A schema-invalid tool input (the model's tool call doesn't match the
    // tool's inputSchema) emits `tool-error`, not `tool-call` — so it never
    // reaches handleToolCall's element/action_request/tool_status branches
    // either. Throwing on it is opt-in (`failOnToolError`): gen-ui sets it
    // because maxSteps is 1 (no possible retry); gen-agent (maxSteps 5) must
    // NOT set it — see the "does not throw" test below.
    it("throws on a tool-error part when failOnToolError is set (invalid tool input)", async () => {
      const strictRunner = createGenRunner({ ...baseConfig, failOnToolError: true });
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-error",
            toolCallId: "call-1",
            toolName: "render_component",
            input: { bad: "shape" },
            error: new Error("invalid tool input"),
          },
        ]),
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await expect(
        strictRunner.run([{ role: "user", content: "hi" }], {}, async () => {})
      ).rejects.toThrow("invalid tool input");
    });

    // ai@7's own multi-step loop (stopWhen: stepCountIs(N), N > 1) resends a
    // tool-error to the model and continues the SAME fullStream with the
    // retried step's parts — confirmed against the real SDK with
    // MockLanguageModelV4 (a tool-error at step 1 followed by recovery text
    // at step 2, both surfacing on one `fullStream` iteration). Throwing here
    // unconditionally would kill gen-agent's turn before step 2 ever runs
    // (#5720 re-review: this broke gen-agent's real retry behavior).
    it("does not throw on tool-error by default — lets a later step's recovery text still arrive", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-error",
            toolCallId: "call-1",
            toolName: "render_component",
            input: { bad: "shape" },
            error: new Error("invalid tool input"),
          },
          { type: "text-delta", text: "recovered" },
        ]),
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const events: GenStreamEvent[] = [];
      await expect(
        runner.run([{ role: "user", content: "hi" }], {}, async (event) => {
          events.push(event);
        })
      ).resolves.toBeUndefined();

      expect(events).toEqual([{ type: "text", content: "recovered" }]);
    });

    it("wraps a non-Error error value in an Error", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([{ type: "error", error: "529 overloaded" }]),
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await expect(
        runner.run([{ role: "user", content: "hi" }], {}, async () => {})
      ).rejects.toThrow("529 overloaded");
    });
  });

  describe("budget stop", () => {
    it("passes maxSteps to stepCountIs", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const { stepCountIs } = await import("ai");
      const runnerWith3 = createGenRunner({ ...baseConfig, maxSteps: 3 });
      await runnerWith3.run([{ role: "user", content: "hi" }], {}, async () => {});

      expect(stepCountIs).toHaveBeenCalledWith(3);
    });

    // #11132: stepCountIs(N) stops the loop after N steps. If every step ends in
    // a tool call (check_availability retries), the run emits no text and the
    // route answers with noOutputMessage. The last step must answer in text.
    async function prepareStepOf(
      config: GenRunnerConfig,
      tools: Record<string, unknown> = {},
      request = "hi"
    ) {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      await createGenRunner(config).run(
        [{ role: "user", content: request }],
        tools,
        async () => {}
      );
      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        prepareStep?: (o: { stepNumber: number; steps?: unknown[] }) => unknown;
      };
      return call.prepareStep;
    }

    const askOnly = {
      activeTools: ["ask_choice"],
      toolChoice: { type: "tool", toolName: "ask_choice" },
    };
    const vagueTime = "Do we have room for 4 on Friday night?";

    it.each([
      ["forces ask_choice on the first step", { ask_choice: {} }, 0, askOnly],
      ["leaves later steps alone", { ask_choice: {} }, 1, undefined],
      ["does nothing on a route without ask_choice", {}, 0, undefined],
    ])("for a request naming only a part of day, %s (#14023)", async (_, tools, step, want) => {
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 }, tools, vagueTime);
      expect(prepareStep?.({ stepNumber: step, steps: [] })).toEqual(want);
    });

    const readStep = { text: "", toolCalls: [{ toolName: "check_availability" }] };

    it("forces a text answer (no tools) on the final step after only read steps", async () => {
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 });
      const steps = [readStep, readStep, readStep, readStep];
      expect(prepareStep?.({ stepNumber: 4, steps })).toEqual({ toolChoice: "none" });
    });

    // #11183: panels (render calls) and an opening sentence are not an answer;
    // a turn that ends on them closes with no written result.
    it.each([
      ["a render call", { text: "", toolCalls: [{ toolName: "render_component" }] }],
      ["an opening sentence", { text: "Let me check.", toolCalls: [] }],
    ])("still forces the closing text after %s", async (_label, step) => {
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 });
      const steps = [readStep, step, readStep, readStep];
      expect(prepareStep?.({ stepNumber: 4, steps })).toEqual({ toolChoice: "none" });
    });

    // A first proposal may still land on the last step after panels, text and reads:
    // the step keeps only write/patch tools, so it can propose or answer, not read.
    it("keeps only write and patch tools on the final step, so a first proposal still goes through", async () => {
      const tools = {
        check_availability: {},
        render_component: {},
        modify_reservation: {},
        propose_form_patch: {},
      };
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 }, tools);
      const steps = [
        { text: "Let me look.", toolCalls: [{ toolName: "check_availability" }] },
        { text: "", toolCalls: [{ toolName: "render_component" }] },
        readStep,
        readStep,
      ];
      expect(prepareStep?.({ stepNumber: 4, steps })).toEqual({
        activeTools: ["modify_reservation", "propose_form_patch"],
      });
    });

    it.each([
      ["a write call", { text: "", toolCalls: [{ toolName: "create_reservation" }] }],
      ["a form patch", { text: "", toolCalls: [{ toolName: "propose_form_patch" }] }],
    ])("leaves the final step alone after a proposal step (%s)", async (_label, visible) => {
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 });
      const steps = [readStep, visible, readStep, readStep];
      expect(prepareStep?.({ stepNumber: 4, steps })).toBeUndefined();
    });

    it("still forces the closing text after a proposal that was rejected (#11213)", async () => {
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 });
      const rejected = {
        text: "",
        toolCalls: [{ toolName: "modify_reservation", toolCallId: "m1" }],
        toolResults: [{ toolCallId: "m1", output: { proposalRejected: true, error: "no" } }],
      };
      const steps = [rejected, readStep, readStep, readStep];
      expect(prepareStep?.({ stepNumber: 4, steps })).toEqual({ toolChoice: "none" });
    });

    it("disables tools after a step emitted an ask_choice question (#13618)", async () => {
      const prepareStep = await prepareStepOf(
        { ...baseConfig, maxSteps: 6 },
        {
          modify_reservation: {},
          notify_waitlist_party: {},
        }
      );
      const asked = {
        text: "",
        toolCalls: [{ toolName: "ask_choice", toolCallId: "q1" }],
        toolResults: [{ toolCallId: "q1", output: { event: { type: "question", id: "q-1" } } }],
      };
      expect(prepareStep?.({ stepNumber: 2, steps: [readStep, asked] })).toEqual({
        toolChoice: "none",
      });
    });

    it("suppresses action_request when ask_choice already emitted a question in the same turn (#13618)", async () => {
      const events: GenStreamEvent[] = [];
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-result",
            toolCallId: "q1",
            toolName: "ask_choice",
            output: { event: { type: "question", id: "q-1", prompt: "Which?", options: [] } },
          },
          {
            type: "tool-call",
            toolCallId: "w1",
            toolName: "notify_waitlist_party",
            input: { guestName: "Patel", partySize: 2 },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      await createGenRunner({ ...baseConfig, maxSteps: 6 }).run(
        [{ role: "user", content: "Text Patel" }],
        { notify_waitlist_party: {} },
        async (e) => {
          events.push(e);
        }
      );
      expect(events.some((e) => e.type === "question")).toBe(true);
      expect(events.some((e) => e.type === "action_request")).toBe(false);
    });

    it("emits action_request for update_table_status after get_table_status when ask_choice was not called (#13713)", async () => {
      const prepareStep = await prepareStepOf(
        { ...baseConfig, maxSteps: 6 },
        {
          get_table_status: {},
          update_table_status: {},
        }
      );
      expect(prepareStep?.({ stepNumber: 1, steps: [readStep] })).toBeUndefined();

      const events: GenStreamEvent[] = [];
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          {
            type: "tool-call",
            toolCallId: "read-1",
            toolName: "get_table_status",
            input: {},
          },
          {
            type: "tool-result",
            toolCallId: "read-1",
            toolName: "get_table_status",
            output: { tables: [{ id: "t1", tableNumber: "1", status: "AVAILABLE" }] },
          },
          {
            type: "tool-call",
            toolCallId: "upd-1",
            toolName: "update_table_status",
            input: { table: "1", status: "OCCUPIED" },
          },
          {
            type: "tool-result",
            toolCallId: "upd-1",
            toolName: "update_table_status",
            output: { pendingConfirmation: true, message: "Ask the user to confirm." },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      await createGenRunner({ ...baseConfig, maxSteps: 6 }).run(
        [{ role: "user", content: "Update any available table's status to occupied right now." }],
        {
          get_table_status: {},
          update_table_status: {
            inputSchema: z.object({
              table: z.string(),
              status: z.enum(["AVAILABLE", "OCCUPIED", "DIRTY", "READY"]),
            }),
            describeProposal: vi.fn().mockResolvedValue({
              options: { table: [{ value: "1", label: "1" }] },
              values: { table: "1" },
            }),
          },
        },
        async (e) => {
          events.push(e);
        }
      );
      expect(events.find((e) => e.type === "action_request")).toMatchObject({
        type: "action_request",
        actionId: "upd-1",
        toolName: "update_table_status",
        toolInput: { table: "1", status: "OCCUPIED" },
        fields: [
          { field: "table", kind: "table", value: "1", options: [{ value: "1", label: "1" }] },
          { field: "status", kind: "select", value: "OCCUPIED" },
        ],
      });
      expect(
        events.find(
          (e) =>
            e.type === "tool_status" && e.tool === "update_table_status" && e.status === "complete"
        )
      ).toMatchObject({ pending: true });
    });

    it("leaves earlier steps untouched", async () => {
      const prepareStep = await prepareStepOf({ ...baseConfig, maxSteps: 5 });
      expect(prepareStep?.({ stepNumber: 3 })).toBeUndefined();
    });

    it("sets no guard for single-step or forced-tool runners", async () => {
      expect(await prepareStepOf({ ...baseConfig, maxSteps: 1 })).toBeUndefined();
      vi.clearAllMocks();
      const forced = await prepareStepOf({
        ...baseConfig,
        toolChoice: { type: "tool", toolName: "render_component" },
      });
      expect(forced).toBeUndefined();
    });
  });

  describe("toolChoice", () => {
    it("passes toolChoice through to streamText when provided", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const forcedRunner = createGenRunner({
        ...baseConfig,
        toolChoice: { type: "tool", toolName: "render_component" },
      });
      await forcedRunner.run([{ role: "user", content: "hi" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.toolChoice).toEqual({ type: "tool", toolName: "render_component" });
    });

    it("omits toolChoice when not provided", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await runner.run([{ role: "user", content: "hi" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.toolChoice).toBeUndefined();
    });
  });

  describe("system prompt injection", () => {
    it("passes the system prompt via instructions with cache control, never inside messages", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await runner.run([{ role: "user", content: "hi" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        instructions: { role: string; content: string; providerOptions?: unknown };
        messages: Array<{ role: string; content: string }>;
      };
      expect(call.instructions).toMatchObject({
        role: "system",
        content: "You are a helpful assistant.",
        providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
      });
      // ai@7 throws AI_InvalidPromptError on any system-role entry in messages.
      expect(call.messages.every((m) => m.role !== "system")).toBe(true);
    });
  });

  describe("provider selection", () => {
    it("runs on the google model with no anthropic provider options when provider is google", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const googleRunner = createGenRunner({
        ...baseConfig,
        provider: "google",
        modelId: "gemini-3.1-flash-lite",
      });
      await googleRunner.run([{ role: "user", content: "hi" }], {}, async () => {});

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.model).toEqual({ provider: "google", modelId: "gemini-3.1-flash-lite" });
      expect(call.providerOptions).toBeUndefined();
    });
  });

  describe("parallel render_component calls", () => {
    // Shape captured from a live gemini-3.1-flash-lite run (2026-11-12): a forced
    // call answered with several parallel calls, each whole in one delta, that
    // repeat element keys.
    const root = { key: "root", type: "Stack" };
    const card = { key: "card", parentKey: "root", type: "Card" };
    const renderCall = (id: string, elements: unknown[]) => [
      { type: "tool-input-start", id, toolName: "render_component" },
      { type: "tool-input-delta", id, delta: JSON.stringify({ elements }) },
      { type: "tool-input-end", id },
      { type: "tool-call", toolCallId: id, toolName: "render_component", input: { elements } },
    ];
    const twoCalls = () =>
      ({
        fullStream: mockAsyncIterable([
          ...renderCall("call-1", [root, card]),
          ...renderCall("call-2", [root]),
        ]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      }) as never;

    it("renders only the first call when render_component is the forced tool", async () => {
      vi.mocked(streamText).mockReturnValueOnce(twoCalls());
      const forcedRunner = createGenRunner({
        ...baseConfig,
        toolChoice: { type: "tool", toolName: "render_component" },
      });

      const events: GenStreamEvent[] = [];
      await forcedRunner.run([{ role: "user", content: "a card" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([
        { type: "element", element: root },
        { type: "element", element: card },
      ]);
    });

    it("renders only the first call when the provider sends no input deltas", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          renderCall("call-1", [root, card])[3],
          renderCall("call-2", [root])[3],
        ]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const forcedRunner = createGenRunner({
        ...baseConfig,
        toolChoice: { type: "tool", toolName: "render_component" },
      });

      const events: GenStreamEvent[] = [];
      await forcedRunner.run([{ role: "user", content: "a card" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([
        { type: "element", element: root },
        { type: "element", element: card },
      ]);
    });

    it("keeps every call when render_component is not forced", async () => {
      vi.mocked(streamText).mockReturnValueOnce(twoCalls());

      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "a card" }], {}, async (event) => {
        events.push(event);
      });

      expect(events).toEqual([
        { type: "element", element: root },
        { type: "element", element: card },
        { type: "element", element: root },
      ]);
    });
  });

  describe("forced render on google (JSON text mode)", () => {
    // Through function calling, gemini-3.1-flash-lite fills only the props the
    // catalog declares: a live production run (2026-11-12) returned a Button
    // with no label and a DataList with `items: null`. As JSON text it writes
    // whole props, so a forced render on google asks for JSON instead.
    const forced = { type: "tool", toolName: "render_component" } as const;
    const button = { key: "b", type: "Button", props: { label: "Cancel" } };
    const renderTool = { description: "render", inputSchema: {}, execute: vi.fn() };
    const textStream = (...chunks: string[]) =>
      ({
        fullStream: mockAsyncIterable(chunks.map((text) => ({ type: "text-delta", text }))),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      }) as never;
    const googleForced = () =>
      createGenRunner({
        ...baseConfig,
        provider: "google",
        modelId: "gemini-3.1-flash-lite",
        toolChoice: forced,
      });

    it("asks for JSON output instead of a tool call", async () => {
      vi.mocked(streamText).mockReturnValueOnce(textStream());

      await googleForced().run(
        [{ role: "user", content: "a button" }],
        { render_component: renderTool },
        async () => {}
      );

      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        tools?: unknown;
        toolChoice?: unknown;
        output?: unknown;
        instructions: { content: string };
      };
      expect(call.tools).toBeUndefined();
      expect(call.toolChoice).toBeUndefined();
      expect(call.output).toEqual({ name: "json" });
      expect(call.instructions.content).toContain("You are a helpful assistant.");
      expect(call.instructions.content).toContain('{"elements":[...]}');
    });

    it("emits each element as its JSON closes in the text, and no text events", async () => {
      const first = JSON.stringify({ key: "root", type: "Stack" });
      vi.mocked(streamText).mockReturnValueOnce(
        textStream(`{"elements":[${first},`, `${JSON.stringify(button)}]}`)
      );

      const events: GenStreamEvent[] = [];
      await googleForced().run(
        [{ role: "user", content: "a button" }],
        { render_component: renderTool },
        async (event) => {
          events.push(event);
        }
      );

      expect(events).toEqual([
        { type: "element", element: { key: "root", type: "Stack" } },
        { type: "element", element: button },
      ]);
    });

    it("fails the run on an element without a string key and type", async () => {
      vi.mocked(streamText).mockReturnValueOnce(textStream('{"elements":[{"type":"Button"}]}'));

      await expect(
        googleForced().run(
          [{ role: "user", content: "a button" }],
          { render_component: renderTool },
          async () => {}
        )
      ).rejects.toThrow(/element without a string key and type/);
    });

    it("fails the run when the JSON document never closes", async () => {
      // A stop other than `length` (a safety or abnormal stop) can end the text
      // mid-element; the elements seen so far must not pass as a whole tree.
      vi.mocked(streamText).mockReturnValueOnce(
        textStream('{"elements":[{"key":"root","type":"Stack"},{"key":"b","type":"Butt')
      );

      await expect(
        googleForced().run(
          [{ role: "user", content: "a button" }],
          { render_component: renderTool },
          async () => {}
        )
      ).rejects.toThrow(/incomplete JSON/);
    });

    it("exposes the prompt it sends, so the spec cache key follows the render mode", () => {
      const base = { systemPrompt: "SYS", toolChoice: forced };

      expect(genRunnerSystemPrompt({ ...base, provider: "google" })).toContain(
        '{"elements":[...]}'
      );
      expect(genRunnerSystemPrompt({ ...base, provider: "anthropic" })).toBe("SYS");
      expect(genRunnerSystemPrompt(base)).toBe("SYS");
      expect(genRunnerSystemPrompt({ systemPrompt: "SYS", provider: "google" })).toBe("SYS");
    });

    it("keeps the tool call for a forced render on anthropic", async () => {
      vi.mocked(streamText).mockReturnValueOnce(textStream());

      await createGenRunner({ ...baseConfig, toolChoice: forced }).run(
        [{ role: "user", content: "a button" }],
        { render_component: renderTool },
        async () => {}
      );

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.tools).toEqual({ render_component: renderTool });
      expect(call.toolChoice).toEqual(forced);
      expect(call.output).toBeUndefined();
    });

    it("keeps tools on google when no render is forced", async () => {
      vi.mocked(streamText).mockReturnValueOnce(textStream("hello"));

      const events: GenStreamEvent[] = [];
      await createGenRunner({ ...baseConfig, provider: "google" }).run(
        [{ role: "user", content: "hi" }],
        { render_component: renderTool },
        async (event) => {
          events.push(event);
        }
      );

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.tools).toEqual({ render_component: renderTool });
      expect(call.output).toBeUndefined();
      expect(events).toEqual([{ type: "text", content: "hello" }]);
    });
  });

  describe("floor plan proposal event", () => {
    const proposal = {
      proposalId: "p1",
      floorPlanId: "fp1",
      rows: [{ op: "remove", tableId: "t1", baseUpdatedAt: "2026-05-01T00:00:00.000Z" }],
      blocked: [],
    };

    async function runWith(output: unknown): Promise<GenStreamEvent[]> {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "tool-result", toolCallId: "c1", toolName: "propose_floor_plan_changes", output },
          { type: "text-delta", text: "Confirm or cancel it beside the plan." },
        ]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], {}, async (event) => {
        events.push(event);
      });
      return events;
    }

    it("emits a floor_plan_proposal line carrying the proposal", async () => {
      const events = await runWith({ ok: true, proposal });

      expect(events).toContainEqual({ type: "floor_plan_proposal", proposal });
    });

    it("emits no proposal line when the tool refused", async () => {
      const events = await runWith({ executed: false, proposalRejected: true, error: "no" });

      expect(events.some((e) => e.type === "floor_plan_proposal")).toBe(false);
      expect(events).toContainEqual({
        type: "tool_status",
        tool: "propose_floor_plan_changes",
        status: "complete",
        failed: true,
      });
    });

    it("leaves the final step alone after a proposal step", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      await runner.run([{ role: "user", content: "x" }], {}, async () => {});
      const { prepareStep } = vi.mocked(streamText).mock.calls[0]![0] as unknown as {
        prepareStep: (s: unknown) => unknown;
      };
      const proposed = { text: "", toolCalls: [{ toolName: "propose_floor_plan_changes" }] };

      expect(prepareStep({ stepNumber: 4, steps: [proposed] })).toBeUndefined();
    });
  });

  describe("patch tool event map", () => {
    const patch = { form: "newReservation", data: { partySize: "6" } };

    async function runWith(toolName: string, output: unknown): Promise<GenStreamEvent[]> {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockAsyncIterable([
          { type: "tool-result", toolCallId: "c1", toolName, output },
        ]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
        providerMetadata: Promise.resolve({}),
      } as never);
      const events: GenStreamEvent[] = [];
      await runner.run([{ role: "user", content: "x" }], {}, async (event) => {
        events.push(event);
      });
      return events;
    }

    it("emits a form_patch line for propose_form_patch", async () => {
      const events = await runWith("propose_form_patch", { ok: true, patch });
      expect(events).toContainEqual({ type: "form_patch", patch });
    });

    it("still emits onboarding_patch for propose_onboarding_patch", async () => {
      const events = await runWith("propose_onboarding_patch", { ok: true, patch });
      expect(events).toContainEqual({ type: "onboarding_patch", patch });
    });

    it.each(["propose_form_patch", "propose_onboarding_patch"])(
      "emits no patch line when %s returns ok:false",
      async (toolName) => {
        const events = await runWith(toolName, { ok: false, error: "nope" });
        expect(events.some((e) => e.type === "form_patch" || e.type === "onboarding_patch")).toBe(
          false
        );
      }
    );
  });

  it("returns toolChoice none when getActiveTools returns an empty array (#13636)", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockAsyncIterable([]),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      providerMetadata: Promise.resolve({}),
    } as never);
    const noToolsRunner = createGenRunner({
      ...baseConfig,
      getActiveTools: () => [],
    });
    await noToolsRunner.run([{ role: "user", content: "hi" }], {}, async () => {});
    const { prepareStep } = vi.mocked(streamText).mock.calls[0]![0] as unknown as {
      prepareStep: (s: unknown) => unknown;
    };
    expect(prepareStep({ stepNumber: 0, steps: [] })).toEqual({ toolChoice: "none" });
  });
});
