import { describe, it, expect, vi } from "vitest";
import type { ChatStreamFn, ChatStreamRequest } from "@mattbutlerengineering/rialto";
import {
  createFormChatStream,
  type FormChatStreamDeps,
  type FormPatchOutcome,
} from "./form-chat-stream.js";

function streamOf(lines: readonly unknown[]): ChatStreamFn {
  return async function* () {
    for (const line of lines) yield line;
  };
}

function request(overrides: Record<string, unknown> = {}): ChatStreamRequest {
  return {
    url: "/api/gen/form-fill",
    body: { form: "newReservation", messages: [{ role: "user", content: "hi" }], ...overrides },
  };
}

async function collect(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const line of iterable) out.push(line);
  return out;
}

const patchLine = (data: Record<string, string>, form = "newReservation") => ({
  type: "form_patch",
  patch: { form, data },
});

/** A gate double: accepts any string-valued patch for its form, rejects a field named `bad`. */
function gate(_draft: Record<string, string>, patch: unknown): Promise<FormPatchOutcome> {
  const p = patch as { form?: string; data?: Record<string, string> };
  if (p.form !== "newReservation" || !p.data) return Promise.resolve({ kind: "malformed" });
  if ("bad" in p.data) {
    return Promise.resolve({ kind: "rejected", errors: { bad: "Bad value" } });
  }
  return Promise.resolve({ kind: "applied", data: p.data });
}

function setup(lines: readonly unknown[], draft: Record<string, string> = { partySize: "2" }) {
  const callbacks = {
    onApplied: vi.fn(),
    onFallback: vi.fn(),
    onMalformed: vi.fn(),
    describeRejection: vi.fn((r: { errors: Record<string, string> }) =>
      Object.entries(r.errors)
        .map(([field, message]) => `${field}: ${message}`)
        .join("; ")
    ),
  };
  const deps: FormChatStreamDeps = {
    base: streamOf(lines),
    form: "newReservation",
    getDraft: () => draft,
    gate,
    ...callbacks,
  };
  return { stream: createFormChatStream(deps), ...callbacks };
}

describe("createFormChatStream", () => {
  it("applies a valid patch and reports the fields that changed", async () => {
    const { stream, onApplied } = setup([patchLine({ partySize: "6", startTime: "19:00" })]);
    await collect(stream(request()));
    expect(onApplied).toHaveBeenCalledWith({
      data: { partySize: "6", startTime: "19:00" },
      changed: ["partySize", "startTime"],
    });
  });

  it("builds a second patch in one turn on the first, not on the stale draft", async () => {
    const seen: Record<string, string>[] = [];
    const deps: FormChatStreamDeps = {
      base: streamOf([patchLine({ partySize: "6" }), patchLine({ startTime: "19:00" })]),
      form: "newReservation",
      getDraft: () => ({ partySize: "2" }),
      gate: (draft, patch) => {
        seen.push(draft);
        return gate(draft, patch);
      },
      onApplied: vi.fn(),
      onFallback: vi.fn(),
      onMalformed: vi.fn(),
      describeRejection: () => "",
    };
    await collect(createFormChatStream(deps)(request()));
    expect(seen).toEqual([{ partySize: "2" }, { partySize: "6" }]);
    expect(deps.onApplied).toHaveBeenLastCalledWith({
      data: { startTime: "19:00" },
      changed: ["startTime"],
    });
  });

  it("turns a rejected patch into chat text naming the field and applies nothing", async () => {
    const { stream, onApplied } = setup([patchLine({ bad: "x" })]);
    const out = await collect(stream(request()));
    expect(onApplied).not.toHaveBeenCalled();
    expect(out).toEqual([{ type: "text", content: "bad: Bad value" }]);
  });

  it("starts a rejection on its own paragraph after streamed text", async () => {
    const { stream } = setup([{ type: "text", content: "Got it." }, patchLine({ bad: "x" })]);
    const out = (await collect(stream(request()))) as { content: string }[];
    expect(out.map((l) => l.content).join("")).toBe("Got it.\n\nbad: Bad value");
  });

  it("drops a malformed patch and one for another form, and reports them", async () => {
    const { stream, onApplied, onMalformed } = setup([
      patchLine({ partySize: "6" }, "walkIn"),
      { type: "form_patch", patch: "nope" },
    ]);
    const out = await collect(stream(request()));
    expect(onApplied).not.toHaveBeenCalled();
    expect(onMalformed).toHaveBeenCalledTimes(2);
    expect(out).toEqual([]);
  });

  it("steps aside for good on a ceiling line and stops reading", async () => {
    const { stream, onFallback } = setup([
      { type: "form_ceiling", fallback: "form" },
      { type: "text", content: "never seen" },
    ]);
    const out = await collect(stream(request()));
    expect(onFallback).toHaveBeenCalledWith("ceiling");
    expect(out).toEqual([]);
  });

  it("steps aside on a stream error but rethrows an abort", async () => {
    const onFallback = vi.fn();
    const failing = createFormChatStream({
      base: async function* () {
        yield* [];
        throw new Error("down");
      },
      form: "newReservation",
      getDraft: () => ({}),
      gate,
      onApplied: vi.fn(),
      onFallback,
      onMalformed: vi.fn(),
      describeRejection: () => "",
    });
    await collect(failing(request()));
    expect(onFallback).toHaveBeenCalledWith("error");

    const aborting = createFormChatStream({
      base: async function* () {
        yield* [];
        throw new DOMException("aborted", "AbortError");
      },
      form: "newReservation",
      getDraft: () => ({}),
      gate,
      onApplied: vi.fn(),
      onFallback: vi.fn(),
      onMalformed: vi.fn(),
      describeRejection: () => "",
    });
    await expect(collect(aborting(request()))).rejects.toThrow("aborted");
  });

  it("sends only the last 6 messages, each capped at 600 characters, starting on a user turn", async () => {
    const seen: ChatStreamRequest[] = [];
    const stream = createFormChatStream({
      base: async function* (req) {
        seen.push(req);
        yield* [];
      },
      form: "newReservation",
      getDraft: () => ({}),
      gate,
      onApplied: vi.fn(),
      onFallback: vi.fn(),
      onMalformed: vi.fn(),
      describeRejection: () => "",
    });
    const messages = Array.from({ length: 9 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: i === 8 ? "x".repeat(700) : `m${i}`,
    }));
    await collect(stream(request({ messages })));
    const sent = (seen[0]?.body as { messages: { role: string; content: string }[] }).messages;
    expect(sent.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(sent.at(-1)?.content).toHaveLength(600);
  });
});
