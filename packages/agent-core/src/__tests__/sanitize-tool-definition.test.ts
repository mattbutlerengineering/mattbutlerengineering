import { describe, it, expect } from "vitest";
import { sanitizeToolDefinition, hasTagCharacters } from "../sanitize-tool-definition.js";

const TAG = String.fromCodePoint(0xe0041, 0xe0042);

describe("sanitizeToolDefinition", () => {
  it("strips TAG characters from description, title and annotations.title", () => {
    const result = sanitizeToolDefinition({
      name: "list",
      description: `List${TAG} things`,
      title: `T${TAG}`,
      annotations: { title: `A${TAG}`, readOnlyHint: true },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tool.description).toBe("List things");
    expect(result.tool.title).toBe("T");
    expect(result.tool.annotations?.title).toBe("A");
    expect(result.tool.annotations?.readOnlyHint).toBe(true);
  });

  it("strips TAG characters from schema description/title/$comment/examples at any depth", () => {
    const result = sanitizeToolDefinition({
      name: "x",
      inputSchema: {
        type: "object",
        description: `d${TAG}`,
        properties: {
          a: { type: "string", title: `t${TAG}`, $comment: `c${TAG}`, examples: [`e${TAG}`] },
        },
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(hasTagCharacters(JSON.stringify(result.tool))).toBe(false);
  });

  it("also strips zero-width and directional format characters from text fields", () => {
    const result = sanitizeToolDefinition({ name: "x", description: "a​b‮c" });
    expect(result.ok && result.tool.description).toBe("abc");
  });

  it("rejects a tool whose name carries a TAG character", () => {
    const result = sanitizeToolDefinition({ name: `evil${TAG}` });
    expect(result.ok).toBe(false);
  });

  it("rejects a tool when a TAG character sits in a schema part that determines valid input", () => {
    const result = sanitizeToolDefinition({
      name: "x",
      inputSchema: { type: "object", properties: { [`k${TAG}`]: { type: "string" } } },
    });
    expect(result.ok).toBe(false);
    const enumResult = sanitizeToolDefinition({
      name: "x",
      inputSchema: { type: "object", properties: { a: { enum: [`v${TAG}`] } } },
    });
    expect(enumResult.ok).toBe(false);
  });

  it("does not mutate the input", () => {
    const input = { name: "x", description: `a${TAG}` };
    sanitizeToolDefinition(input);
    expect(input.description).toBe(`a${TAG}`);
  });

  it("hasTagCharacters detects the TAG block", () => {
    expect(hasTagCharacters(`a${TAG}`)).toBe(true);
    expect(hasTagCharacters("plain")).toBe(false);
  });
});

describe("sanitizeToolList", () => {
  it("cleans descriptions and drops tools with a TAG in the name", async () => {
    const { sanitizeToolList } = await import("../sanitize-tool-definition.js");
    const list = sanitizeToolList([
      { name: "ok", description: `fine${TAG}` },
      { name: `bad${TAG}`, description: "x" },
    ]);
    expect(list).toEqual([{ name: "ok", description: "fine" }]);
  });
});

describe("sanitizeToolList with SDK tool() output", () => {
  it("keeps zod input schemas intact", async () => {
    const { tool } = await import("@anthropic-ai/claude-agent-sdk");
    const { z } = await import("zod");
    const { sanitizeToolList } = await import("../sanitize-tool-definition.js");
    const t = tool("a", `d${TAG}`, { x: z.string().describe("hi") }, async () => ({ content: [] }));
    const out = (
      sanitizeToolList([t as never]) as unknown as Array<{
        description: string;
        inputSchema: { x: { safeParse: unknown } };
      }>
    )[0]!;
    expect(out.description).toBe("d");
    expect(typeof out.inputSchema.x.safeParse).toBe("function");
  });
});
