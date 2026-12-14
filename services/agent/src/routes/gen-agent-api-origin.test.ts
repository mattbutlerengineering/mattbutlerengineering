import { describe, it, expect } from "vitest";
import { agentApiOrigin, createAgentApiClient } from "./gen-agent.js";

describe("agentApiOrigin", () => {
  it("drops the /api suffix prod's API_BASE_URL carries, since api-client paths are absolute", () => {
    // Verbatim, this produced https://api.example.com/api/api/v1/reservations: a 404.
    expect(agentApiOrigin("https://api.example.com/api")).toBe("https://api.example.com");
  });

  it("keeps a local origin with its port", () => {
    expect(agentApiOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("falls back to the local reservations API when unset or invalid", () => {
    expect(agentApiOrigin(undefined)).toBe("http://localhost:3000");
    expect(agentApiOrigin("not a url")).toBe("http://localhost:3000");
  });
});

describe("createAgentApiClient", () => {
  it("sends x-acted-via: agent and the caller's own bearer token on every call", async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers) });
      return new Response(JSON.stringify({ data: { total: 0, offset: 0, items: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const api = createAgentApiClient("tok_staff");
      // A real call: an error here fails the test rather than being swallowed.
      await expect(api.availability.listChanges("v1", { limit: 1 })).resolves.toMatchObject({
        total: 0,
      });
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("/api/v1/");
    expect(calls[0]?.headers.get("x-acted-via")).toBe("agent");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer tok_staff");
  });
});
