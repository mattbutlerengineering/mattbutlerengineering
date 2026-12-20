import { describe, it, expect, vi } from "vitest";

const doStreamSpy = vi.hoisted(() => vi.fn());

// This file deliberately uses the REAL `ai` package. Production broke
// (first-ever live generation, 2026-10-24) because streamText@7 rejects
// system-role entries inside `messages` with AI_InvalidPromptError ("Use the
// instructions option instead") — and every other gen test mocks `ai`, so its
// prompt-standardization contract was never exercised. Only the provider is
// stubbed: a minimal model whose stream ends immediately.
vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: vi.fn(() => ({
    specificationVersion: "v3",
    provider: "anthropic",
    modelId: "claude-haiku-5-5",
    supportedUrls: {},
    doGenerate: async () => {
      throw new Error("doGenerate not expected");
    },
    doStream: async (options: unknown) => {
      doStreamSpy(options);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({
              type: "finish",
              finishReason: "stop",
              usage: { inputTokens: 1, outputTokens: 1 },
            });
            controller.close();
          },
        }),
      };
    },
  })),
}));

import { createGenRunner } from "./gen-runner.js";

describe("gen-runner prompt contract against the real ai package", () => {
  it("builds a prompt streamText accepts — no system message inside messages", async () => {
    doStreamSpy.mockClear();
    const runner = createGenRunner({
      systemPrompt: "catalog prompt",
      modelId: "claude-haiku-5-5",
      maxOutputTokens: 128,
      maxSteps: 1,
    });

    let caught: Error | null = null;
    try {
      await runner.run([{ role: "user", content: "a card" }], {}, async () => {});
    } catch (err) {
      caught = err instanceof Error ? err : new Error(String(err));
    }

    // The stub model's stream shape may legitimately trip other SDK errors;
    // the one failure this test exists to forbid is prompt standardization
    // rejecting the runner's message shape.
    expect(caught?.name).not.toBe("AI_InvalidPromptError");
    expect(caught?.message ?? "").not.toContain("System messages are not allowed");
  });

  it("forwards split static+dynamic system blocks with cacheControl exclusively on the static prefix (#12941)", async () => {
    doStreamSpy.mockClear();
    const runner = createGenRunner({
      systemPrompt: {
        staticPrefix: "STATIC PREFIX",
        dynamicContext: "Today is Saturday.",
      },
      modelId: "claude-haiku-5-5",
      maxOutputTokens: 128,
      maxSteps: 1,
    });

    let caught: Error | null = null;
    try {
      await runner.run([{ role: "user", content: "hi" }], {}, async () => {});
    } catch (err) {
      caught = err instanceof Error ? err : new Error(String(err));
    }

    expect(caught?.name).not.toBe("AI_InvalidPromptError");
    expect(doStreamSpy).toHaveBeenCalledOnce();
    const callOptions = doStreamSpy.mock.calls[0]![0] as {
      prompt: Array<{ role: string; content: unknown; providerOptions?: unknown }>;
    };
    const systemEntries = callOptions.prompt.filter((m) => m.role === "system");
    expect(systemEntries).toEqual([
      {
        role: "system",
        content: "STATIC PREFIX",
        providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
      },
      {
        role: "system",
        content: "Today is Saturday.",
        providerOptions: undefined,
      },
    ]);
  });
});
