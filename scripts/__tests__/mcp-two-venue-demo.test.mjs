import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  DEMO_VENUES,
  TOKEN_NAME,
  buildMintTokenRequest,
  ensureDemoVenues,
  planVenueCreation,
  revokeDemoTokens,
  runDemo,
} from "../lib/mcp-two-venue-demo.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = readFileSync(join(root, ".github/workflows/mcp-two-venue-demo.yml"), "utf-8");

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
    const existing = DEMO_VENUES.map((v, i) => ({ id: `v${i}`, name: v.name }));
    expect(planVenueCreation(existing)).toEqual([]);
  });

  it("creates only the missing one, matched by name", () => {
    const plan = planVenueCreation([
      { id: "x", name: "Demo Venue A" },
      { id: "y", name: "Other" },
    ]);
    expect(plan.map((v) => v.name)).toEqual(["Demo Venue B"]);
  });

  it("makes no write calls when both exist", async () => {
    const call = vi.fn(async () => ({
      data: DEMO_VENUES.map((v, i) => ({ id: `v${i}`, name: v.name })),
    }));
    const result = await ensureDemoVenues(call);
    expect(result.created).toEqual([]);
    expect(call.mock.calls.every(([method]) => method === "GET")).toBe(true);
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
  it("mints a read-only token and asks once per venue", async () => {
    const minted = [];
    const userCall = async (method, path, body) => {
      if (method === "GET" && path.startsWith("/api/v1/venues")) {
        return { data: DEMO_VENUES.map((v, i) => ({ id: `v${i}`, name: v.name })) };
      }
      if (path === "/api/v1/me/tokens") {
        minted.push(body);
        return { data: { id: "t", token: "secret-token" } };
      }
      throw new Error(`unexpected ${method} ${path}`);
    };
    const asked = [];
    const makeMcpCall = (token) => async (_m, _p, body) => {
      asked.push({ token, venueId: body.params.arguments.venueId });
      return { result: { content: [] } };
    };
    const out = await runDemo({ userCall, makeMcpCall });
    expect(minted).toEqual([{ name: TOKEN_NAME, expiresInDays: 1 }]);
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
