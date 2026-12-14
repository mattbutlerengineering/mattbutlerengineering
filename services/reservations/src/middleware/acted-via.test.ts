import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerActedVia } from "./acted-via.js";

async function actedViaSeenFor(headers: Record<string, string>): Promise<unknown> {
  const app = Fastify();
  registerActedVia(app);
  app.get("/probe", async (request) => ({ actedVia: request.actedVia }));
  const response = await app.inject({ method: "GET", url: "/probe", headers });
  await app.close();
  return response.json().actedVia;
}

describe("registerActedVia", () => {
  it("sets request.actedVia to 'agent' when the header says so", async () => {
    expect(await actedViaSeenFor({ "x-acted-via": "agent" })).toBe("agent");
  });

  it("is null without the header", async () => {
    expect(await actedViaSeenFor({})).toBeNull();
  });

  it("ignores any other header value", async () => {
    expect(await actedViaSeenFor({ "x-acted-via": "admin" })).toBeNull();
    expect(await actedViaSeenFor({ "x-acted-via": "AGENT" })).toBeNull();
  });
});
