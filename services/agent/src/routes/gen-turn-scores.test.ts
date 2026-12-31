import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTurnScorer } from "./gen-turn-scores.js";

const TRACE = "0af7651916cd43dd8448eb211c80319c";
const log = { warn: vi.fn() };
const fetchMock = vi.fn();

function scoresSent(): Array<{ name: string; value: number; traceId: string }> {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse((init as { body: string }).body));
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-test");
  vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-test");
  vi.stubEnv("LANGFUSE_BASE_URL", "https://langfuse.example");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("createTurnScorer", () => {
  it("scores a failed tool, a held write, a completed form and a fallback", async () => {
    const scorer = createTurnScorer();
    scorer.observe({ type: "tool_status", tool: "a", status: "complete", failed: true });
    scorer.observe({ type: "tool_status", tool: "b", status: "complete", pending: true });
    scorer.observe({ type: "form_patch" } as never);
    scorer.markFallback();
    await scorer.flush(TRACE, log);
    expect(
      scoresSent()
        .map((s) => s.name)
        .sort()
    ).toEqual(["fallback-provider", "form-completed", "held-for-confirmation", "tool-error"]);
    expect(scoresSent().every((s) => s.traceId === TRACE && s.value === 1)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe("https://langfuse.example/api/public/scores");
    expect(init.headers.Authorization).toBe(
      `Basic ${Buffer.from("pk-test:sk-test").toString("base64")}`
    );
  });

  it("sends nothing for an uneventful turn", async () => {
    const scorer = createTurnScorer();
    scorer.observe({ type: "text", content: "hi" });
    await scorer.flush(TRACE, log);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends nothing without Langfuse keys or a trace id", async () => {
    const scorer = createTurnScorer();
    scorer.markFallback();
    await scorer.flush(undefined, log);
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
    await scorer.flush(TRACE, log);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs a score failure and never throws", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    const scorer = createTurnScorer();
    scorer.markFallback();
    await expect(scorer.flush(TRACE, log)).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
  });
});
