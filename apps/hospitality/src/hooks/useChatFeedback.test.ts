import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useChatFeedback } from "./useChatFeedback.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ accessToken: "token-1", signInSilent: vi.fn() }),
}));

const SOURCE_ROOT = join(import.meta.dirname, "..");

function chatPanelFiles(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
    .filter((file) => /<ChatPanel\b/.test(readFileSync(join(SOURCE_ROOT, file), "utf8")));
}

afterEach(() => vi.unstubAllGlobals());

describe("useChatFeedback", () => {
  it("posts the vote to the feedback endpoint as the signed-in user", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useChatFeedback());

    await result.current({ traceId: "a".repeat(32), rating: "up" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/gen/feedback");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token-1");
    expect(JSON.parse(init.body as string)).toEqual({ traceId: "a".repeat(32), rating: "up" });
  });

  it("is given to every chat panel in the app", () => {
    const files = chatPanelFiles();
    expect(files.length).toBeGreaterThanOrEqual(4);
    const without = files.filter(
      (file) => !readFileSync(join(SOURCE_ROOT, file), "utf8").includes("onFeedback={")
    );
    expect(without).toEqual([]);
  });
});
