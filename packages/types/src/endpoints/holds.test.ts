import { describe, expect, it } from "vitest";
import { holdEndpoints } from "./holds.js";

const statuses = (def: { responses: object }) => Object.keys(def.responses).map(Number);

describe("holdEndpoints", () => {
  it("declares every status the holds routes answer today", () => {
    expect(statuses(holdEndpoints.create)).toEqual([201, 400, 403, 404, 409, 422]);
    expect(statuses(holdEndpoints.get)).toEqual([200, 403, 404]);
    expect(statuses(holdEndpoints.release)).toEqual([200, 401, 403, 404]);
    expect(statuses(holdEndpoints.confirm)).toEqual([201, 400, 401, 403, 404, 409, 410, 422]);
  });

  it("reuses one 403 fragment across every definition", () => {
    const forbidden = Object.values(holdEndpoints).map(
      (def) => (def.responses as Record<number, unknown>)[403]
    );
    expect(new Set(forbidden).size).toBe(1);
  });

  it("requires the session header on release and confirm, not on create", () => {
    expect(holdEndpoints.create.headers.safeParse({}).success).toBe(true);
    expect(holdEndpoints.release.headers.safeParse({}).success).toBe(false);
    expect(holdEndpoints.confirm.headers.safeParse({}).success).toBe(false);
  });
});
