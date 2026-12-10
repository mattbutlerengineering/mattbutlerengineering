import { describe, it, expect, vi } from "vitest";

const generateTextMock = vi.fn();
const outputObjectMock = vi.fn();

vi.mock("ai", () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
  Output: { object: (...args: unknown[]) => outputObjectMock(...args) },
}));

import { createAnthropicVisionClient } from "./floor-plan-vision-client.js";
import { VisionTablesSchema } from "./floor-plan-image-import.js";

describe("createAnthropicVisionClient", () => {
  it("sends the image as a user message and maps the model's output to a VisionResult", async () => {
    generateTextMock.mockResolvedValue({
      output: { tables: [{ seats: 4, shape: "circle" }] },
      usage: { inputTokens: 100, outputTokens: 20 },
      providerMetadata: { anthropic: { cacheCreationInputTokens: 0 } },
    });

    const client = createAnthropicVisionClient();
    const image = new Uint8Array([1, 2, 3]);
    const result = await client.readTables(image, "image/png", 2048);

    expect(result).toEqual({
      tables: [{ seats: 4, shape: "circle" }],
      usage: { inputTokens: 100, outputTokens: 20 },
      providerMetadata: { anthropic: { cacheCreationInputTokens: 0 } },
    });

    expect(generateTextMock).toHaveBeenCalledTimes(1);
    const call = generateTextMock.mock.calls[0]![0] as {
      maxOutputTokens: number;
      messages: unknown;
    };
    expect(call.maxOutputTokens).toBe(2048);
    expect(call.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: expect.stringContaining("restaurant dining room") },
          { type: "image", image, mediaType: "image/png" },
        ],
      },
    ]);
    expect(outputObjectMock).toHaveBeenCalledWith({ schema: VisionTablesSchema });
  });
});
