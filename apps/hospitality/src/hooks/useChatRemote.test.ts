import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createApiClient } from "@mbe/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatRemote, useChatRemote } from "./useChatRemote.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ accessToken: "token-1", signInSilent: vi.fn() }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: { id: "v1" } }),
}));

const mockFetch = vi.fn<typeof fetch>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function remote() {
  const api = createApiClient({ baseUrl: "http://api.test", maxRetries: 0 });
  return createChatRemote(api.chatConversations, "v1");
}

const SOURCE_ROOT = join(import.meta.dirname, "..");

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("createChatRemote", () => {
  it("loads the newest conversation of the venue as a page of messages", async () => {
    mockFetch
      .mockResolvedValueOnce(json({ success: true, data: [{ id: "c1", title: "t" }] }))
      .mockResolvedValueOnce(
        json({
          success: true,
          data: {
            id: "c1",
            title: "t",
            messages: [
              {
                position: 4,
                idempotencyKey: "k4",
                role: "user",
                content: "hi",
                toolState: null,
                proposalState: null,
              },
            ],
          },
        })
      );

    const page = await remote().load();

    expect(String(mockFetch.mock.calls[0]![0])).toContain("/api/gen/conversations?venueId=v1");
    expect(String(mockFetch.mock.calls[1]![0])).toContain("/api/gen/conversations/c1?venueId=v1");
    expect(page).toEqual({
      conversationId: "c1",
      messages: [
        {
          position: 4,
          key: "k4",
          role: "user",
          content: "hi",
          toolState: null,
          proposalState: null,
        },
      ],
    });
  });

  it("answers null when there is no conversation yet, or it is gone", async () => {
    mockFetch.mockResolvedValueOnce(json({ success: true, data: [] }));
    await expect(remote().load()).resolves.toBeNull();

    mockFetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(remote().load("gone")).resolves.toBeNull();
  });

  it("lets other failures through, so the chat falls back to its tab copy", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(remote().load("c1")).rejects.toBeDefined();
  });

  it("loads the page before a position", async () => {
    mockFetch.mockResolvedValueOnce(
      json({ success: true, data: { id: "c1", title: "t", messages: [] } })
    );

    await remote().loadEarlier("c1", 4);

    expect(String(mockFetch.mock.calls[0]![0])).toContain("before=4");
  });

  it("creates a conversation at the venue", async () => {
    mockFetch.mockResolvedValueOnce(json({ success: true, data: { id: "c9" } }, 201));

    await expect(remote().create()).resolves.toBe("c9");
    expect(JSON.parse(String(mockFetch.mock.calls[0]![1]?.body))).toEqual({ venueId: "v1" });
  });

  it("puts a message under its key with the venue", async () => {
    mockFetch.mockResolvedValueOnce(json({ success: true, data: null }));

    await remote().putMessage("c1", "k1", { role: "user", content: "hi" });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toContain("/api/gen/conversations/c1/messages/k1");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ venueId: "v1", role: "user", content: "hi" });
  });

  it("treats a proposal that already has an outcome as done", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(remote().setProposal("c1", "k1", "cancelled")).resolves.toBeUndefined();

    mockFetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(remote().setProposal("c1", "k1", "cancelled")).rejects.toBeDefined();
  });

  it("writes nothing to the console while it works", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch.mockResolvedValue(json({ success: true, data: null }));

    await remote().putMessage("c1", "k1", { role: "user", content: "secret guest note" });

    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    log.mockRestore();
    error.mockRestore();
  });
});

describe("useChatRemote", () => {
  it("follows the selected venue", () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: new QueryClient() }, children);
    const { result } = renderHook(() => useChatRemote(), { wrapper });
    expect(result.current).toBeDefined();
  });
});

describe("hosts", () => {
  it("every ChatPanel that keeps a conversation also gets the stored copy", () => {
    const hosts = readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
      .map((file) => [file, readFileSync(join(SOURCE_ROOT, file), "utf8")] as const)
      .filter(([, source]) => /<ChatPanel\b[^>]*storageKey=/s.test(source));

    expect(hosts.map(([file]) => file).sort()).toEqual([
      join("components", "DashboardLayout.tsx"),
      join("pages", "ChatPage.tsx"),
    ]);
    hosts.forEach(([, source]) => expect(source).toMatch(/remote=\{/));
  });
});
