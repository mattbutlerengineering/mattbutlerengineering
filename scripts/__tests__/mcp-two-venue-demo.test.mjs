import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  DEMO_VENUES,
  TOKEN_NAME,
  buildMintTokenRequest,
  ensureDemoVenues,
  ensureVenueSeeded,
  planVenueCreation,
  revokeDemoTokens,
  runDemo,
} from "../lib/mcp-two-venue-demo.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = readFileSync(join(root, ".github/workflows/mcp-two-venue-demo.yml"), "utf-8");

const memberVenues = DEMO_VENUES.map((v, i) => ({ id: `v${i}`, name: v.name }));
const FIXED_NOW = () => new Date("2026-11-28T20:00:00Z");

describe("token request", () => {
  it("asks for read-only scope only", () => {
    const request = buildMintTokenRequest();
    expect(request.write).not.toBe(true);
    expect(Object.keys(request).sort()).toEqual(["expiresInDays", "name"]);
    expect(request.name).toBe(TOKEN_NAME);
  });
});

describe("venue creation plan", () => {
  it("skips creation when both demo venues exist", () => {
    expect(planVenueCreation(memberVenues)).toEqual([]);
  });

  it("creates only the missing one, matched by name", () => {
    const plan = planVenueCreation([
      { id: "x", name: "Demo Venue A" },
      { id: "y", name: "Other" },
    ]);
    expect(plan.map((v) => v.name)).toEqual(["Demo Venue B"]);
  });
});

describe("ensureDemoVenues", () => {
  it("makes no write calls when both exist for the member", async () => {
    const userCall = vi.fn();
    const memberCall = vi.fn(async () => ({ data: memberVenues }));
    const result = await ensureDemoVenues(userCall, memberCall);
    expect(result.created).toBe(0);
    expect(userCall).not.toHaveBeenCalled();
  });

  it("looks venues up through the member-scoped call, never the user's admin list", async () => {
    const userCall = vi.fn(async () => ({ data: {} }));
    // A foreign "Demo Venue A" is invisible to the member list, so it is created.
    let created = false;
    const memberCall = vi.fn(async () => ({
      data: created ? memberVenues : [{ id: "v1", name: "Demo Venue B" }],
    }));
    userCall.mockImplementation(async (method, path, body) => {
      expect(method).toBe("POST");
      expect(path).toBe("/api/v1/venues");
      expect(body.name).toBe("Demo Venue A");
      created = true;
      return { data: { id: "v0" } };
    });
    const result = await ensureDemoVenues(userCall, memberCall);
    expect(result.created).toBe(1);
    expect(result.venues.map((v) => v.id)).toEqual(["v0", "v1"]);
    expect(userCall.mock.calls.every(([method]) => method === "POST")).toBe(true);
  });
});

describe("ensureVenueSeeded", () => {
  const venue = { id: "v0", name: "Demo Venue A" };

  function fakeApi({ tables, reservations }) {
    const writes = [];
    const call = async (method, path, body) => {
      if (method === "GET" && path.startsWith("/api/v1/tables")) return { data: tables };
      if (method === "GET" && path.startsWith("/api/v1/reservations")) {
        expect(path).toContain("date=2026-11-28");
        return { data: reservations };
      }
      writes.push([method, path, body]);
      return { data: { id: "t-new" } };
    };
    return { call, writes };
  }

  it("seeds a table and today's reservations when the venue has neither", async () => {
    const { call, writes } = fakeApi({ tables: [], reservations: [] });
    const out = await ensureVenueSeeded(call, venue, FIXED_NOW);
    expect(out.seeded).toBe(3);
    expect(writes.filter(([, p]) => p === "/api/v1/tables")).toHaveLength(1);
    const posted = writes.filter(([, p]) => p === "/api/v1/reservations");
    expect(posted).toHaveLength(3);
    expect(posted[0][2].tableId).toBe("t-new");
    expect(posted[0][2].startTime).toMatch(/^2026-11-28T18:00:00-08:00$/);
  });

  it("seeds today's reservations for an existing venue with a table but none today", async () => {
    const { call, writes } = fakeApi({ tables: [{ id: "t1" }], reservations: [] });
    await ensureVenueSeeded(call, venue, FIXED_NOW);
    expect(writes.some(([, p]) => p === "/api/v1/tables")).toBe(false);
    expect(writes.filter(([, p]) => p === "/api/v1/reservations")).toHaveLength(3);
  });

  it("makes no writes when the venue already has reservations today", async () => {
    const { call, writes } = fakeApi({ tables: [{ id: "t1" }], reservations: [{ id: "r1" }] });
    expect((await ensureVenueSeeded(call, venue, FIXED_NOW)).seeded).toBe(0);
    expect(writes).toEqual([]);
  });

  it("fails the run when a reservation cannot be created", async () => {
    const call = async (method, path) => {
      if (method === "GET")
        return { data: path.startsWith("/api/v1/tables") ? [{ id: "t1" }] : [] };
      throw new Error("POST /api/v1/reservations failed with HTTP 409");
    };
    await expect(ensureVenueSeeded(call, venue, FIXED_NOW)).rejects.toThrow(/HTTP 409/);
  });
});

describe("revoke", () => {
  it("deletes only tokens this demo minted", async () => {
    const calls = [];
    const call = async (method, path) => {
      calls.push([method, path]);
      return method === "GET"
        ? {
            data: [
              { id: "t1", name: TOKEN_NAME },
              { id: "t2", name: "mine" },
            ],
          }
        : null;
    };
    expect(await revokeDemoTokens(call)).toBe(1);
    expect(calls).toContainEqual(["DELETE", "/api/v1/me/tokens/t1"]);
    expect(calls).not.toContainEqual(["DELETE", "/api/v1/me/tokens/t2"]);
  });
});

describe("runDemo", () => {
  it("mints a read-only token first, masks it, and asks once per venue", async () => {
    const order = [];
    const userCall = async (method, path, body) => {
      if (path === "/api/v1/me/tokens") {
        order.push("mint");
        expect(body).toEqual({ name: TOKEN_NAME, expiresInDays: 1 });
        return { data: { id: "t", token: "secret-token" } };
      }
      if (method === "GET")
        return { data: path.startsWith("/api/v1/tables") ? [{ id: "t1" }] : [{ id: "r" }] };
      throw new Error(`unexpected ${method} ${path}`);
    };
    const asked = [];
    const masked = [];
    const makeMcpCall = (token) => async (method, path, body) => {
      if (path.startsWith("/api/v1/venues")) return { data: memberVenues };
      asked.push({ token, venueId: body.params.arguments.venueId });
      return { result: { content: [] } };
    };
    const out = await runDemo({ userCall, makeMcpCall, onToken: (t) => masked.push(t) });
    expect(order).toEqual(["mint"]);
    expect(masked).toEqual(["secret-token"]);
    expect(asked.map((a) => a.venueId)).toEqual(["v0", "v1"]);
    expect(JSON.stringify(out)).not.toContain("secret-token");
  });
});

describe("mcp-two-venue-demo workflow", () => {
  it("is dispatch-only with read-only repo permissions", () => {
    expect(workflow).toContain("workflow_dispatch");
    expect(workflow).not.toMatch(/\n {2}(push|pull_request|schedule|workflow_run):/);
    expect(workflow).toMatch(/permissions:\n {2}contents: read\n/);
  });

  it("serializes runs without cancelling a revoke", () => {
    expect(workflow).toMatch(
      /concurrency:\n {2}group: mcp-two-venue-demo\n {2}cancel-in-progress: false/
    );
  });

  it("revokes the token in an always() step that runs after the demo", () => {
    const runIndex = workflow.indexOf("scripts/mcp-two-venue-demo.mjs run");
    const revokeIndex = workflow.indexOf("scripts/mcp-two-venue-demo.mjs revoke");
    expect(runIndex).toBeGreaterThan(-1);
    expect(revokeIndex).toBeGreaterThan(runIndex);
    const revokeStep = workflow.slice(workflow.lastIndexOf("- name:", revokeIndex), revokeIndex);
    expect(revokeStep).toContain("if: always()");
  });

  it("masks the Auth0 token and uploads the transcript artifact", () => {
    expect(workflow).toContain("::add-mask::");
    expect(workflow).toContain("actions/upload-artifact@");
  });

  it("never requests write scope and pins every action by sha", () => {
    expect(workflow).not.toMatch(/write:\s*true/);
    for (const line of workflow.split("\n").filter((l) => l.includes("uses:"))) {
      expect(line).toMatch(/@[0-9a-f]{40}/);
    }
  });
});
